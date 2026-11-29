# syntax=docker/dockerfile:1
#
# Guest i386 de l'image de référence : rootfs bootable et disque applicatif.
#
# Contexte de construction attendu : la racine du dépôt.
#   docker build --platform linux/386 -f tools/build-reference-image/guest.Dockerfile \
#     --target rootfs .
#
# Trois étages, trois rôles :
#
#   outils      Debian i386 + chaîne de compilation + Ruby compilé depuis les
#               sources. Jamais publié tel quel : il sert de base au disque
#               applicatif, dont les gemmes natives doivent être compilées pour
#               i386 par le MÊME Ruby que celui qui les exécutera.
#   rootfs      le disque hda. Noyau, initrd, bibliothèques d'exécution, Ruby
#               repris de `outils`, scripts du guest. Aucune chaîne de
#               compilation : elle pèse plus de 400 Mio et ne sert à rien après
#               la construction.
#   disque-app  le disque hdb. Arbre de l'application, bundle compilé, base
#               SQLite migrée et invariant déjà créé — l'invariant existe donc
#               AVANT le premier boot, ce qui est la condition d'une preuve de
#               persistance après boot à froid.
#
# Aucun secret n'est requis nulle part : ni `ARG`, ni `ENV`, ni fichier monté.
# `verify-pinning.mjs` le vérifie, et la construction échoue sinon.

########################################################################
# Étage `outils` : Ruby compilé, chaîne de compilation complète.
########################################################################
FROM i386/debian:bookworm-slim@sha256:72b77a38b741753a64ebd7ff26c200d5eb5119f8b385409c5aaaa1aee12e9045 AS outils

# Personnalité 32 bits pour toute la construction. Docker ne la pose pas sur une
# image linux/386 : `uname -m` y renvoie « x86_64 », celui du noyau hôte, alors
# que le userland est bien en 32 bits. Les autoconf s'y trompent et Ruby se
# compile en ELF32 correct mais s'étiquette `x86_64-linux-x32`, un triplet qui
# n'existe pas ; RubyGems raisonne ensuite sur une plateforme fantôme.
# `linux32` appelle personality(PER_LINUX32) et rend le triplet i686.
# Constat repris de RailsBox Live (MIT), tools/build-v86-image/base/Dockerfile
# au commit a36baf0bcbdec65ca3749ba1fb6d7b94e4abd594.
SHELL ["linux32", "/bin/sh", "-c"]

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8

RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      build-essential pkg-config patch \
      libyaml-dev zlib1g-dev libssl-dev libffi-dev libgmp-dev libreadline-dev \
      libsqlite3-dev libxml2-dev libxslt1-dev bison \
      curl ca-certificates; \
    rm -rf /var/lib/apt/lists/*

# Ruby exact, depuis les sources : les dépôts bookworm i386 ne fournissent que
# 3.1, et une archive vérifiée par empreinte est plus reproductible qu'un paquet
# dont la version bouge avec les mises à jour du miroir.
ARG RUBY_VERSION=3.3.12
ARG RUBY_URL=https://cache.ruby-lang.org/pub/ruby/3.3/ruby-3.3.12.tar.gz
ARG RUBY_SHA256=b06d63beae271933033e27f0a389bc582a009e7845357d44365c39de525a051b
RUN set -eu; \
    curl -fsSL "$RUBY_URL" -o /tmp/ruby.tar.gz; \
    echo "$RUBY_SHA256  /tmp/ruby.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/ruby.tar.gz -C /tmp; \
    cd "/tmp/ruby-${RUBY_VERSION}"; \
    ./configure --disable-install-doc --enable-shared; \
    make -j"$(nproc)"; \
    make install; \
    cd /; rm -rf /tmp/ruby*; \
    test "$(ruby -e 'print RUBY_VERSION')" = "$RUBY_VERSION"

# nokogiri contre les bibliothèques du système : la compilation de son libxml2
# embarqué échoue sous i386 (constat de RailsBox Live, même commit).
ENV NOKOGIRI_USE_SYSTEM_LIBRARIES=true

# PostgreSQL (#343, ADR 0056) : `libpq-dev` pour compiler la gemme `pg` en i386, et le serveur pour
# préparer, à la fabrication du paquet, le cluster d'une application qui déclare
# `adapter: postgresql`. Une instruction À PART, après Ruby : l'ajouter à la liste du haut
# recompilerait Ruby à chaque construction sans cache.
#
# L'utilisateur `postgres` est créé AVANT le paquet, avec un uid et un gid FIXES
# (`sources.json`, `postgresql.utilisateur`) : le datadir naît ici et s'ouvre dans l'étage `rootfs`,
# et un uid attribué par ordre d'installation pourrait différer d'un étage à l'autre — le serveur
# refuserait alors un datadir qui ne lui appartient pas.
#
# Le postinst de postgresql-common crée d'office un cluster `main` dans /var/lib/postgresql : il est
# retiré, comme dans RailsBox (tools/build-v86-image/base/Dockerfile). Le cluster d'un coffre vit
# sur son disque de données, nulle part ailleurs.
RUN set -eu; \
    groupadd --system --gid 990 postgres; \
    useradd --system --uid 990 --gid 990 --home-dir /var/lib/postgresql --shell /bin/sh postgres; \
    apt-get update; \
    apt-get install -y --no-install-recommends libpq-dev postgresql-15; \
    rm -rf /var/lib/apt/lists/*; \
    pg_dropcluster --stop 15 main 2>/dev/null || true; \
    rm -rf /var/lib/postgresql/15/main /etc/postgresql/15/main; \
    test "$(id -u postgres)" = 990; \
    /usr/lib/postgresql/15/bin/postgres --version | grep -q '(PostgreSQL) 15\.'

########################################################################
# Étage `rootfs` : le disque hda, sans chaîne de compilation.
########################################################################
FROM i386/debian:bookworm-slim@sha256:72b77a38b741753a64ebd7ff26c200d5eb5119f8b385409c5aaaa1aee12e9045 AS rootfs

SHELL ["linux32", "/bin/sh", "-c"]
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8

# Noyau bootable directement par v86 (bzImage + initrd, sans amorceur), les
# bibliothèques d'exécution des gemmes natives, iproute2 pour lever la boucle
# locale — sans elle Puma n'a pas de 127.0.0.1 — et python3 pour le pont série.
#
# `python3` et non `python3-minimal` : le paquet minimal n'embarque ni `json`,
# ni `http.client`, ni `threading`. Le pont y meurt à l'import, et comme il est
# le processus 1, sa mort devient une panique du noyau — observé le 2026-08-23,
# diagnostic invisible sans la boucle de garde de `guest-init.sh`. L'écart de
# taille (~15 Mio) est le prix d'un guest qui démarre.
RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      linux-image-686 initramfs-tools \
      libsqlite3-0 libxml2 libxslt1.1 zlib1g libyaml-0-2 \
      libssl3 libffi8 libgmp10 libreadline8 \
      python3 iproute2 procps; \
    rm -rf /var/lib/apt/lists/*; \
    update-initramfs -u -k all

# Les modules du noyau pèsent 188 Mio sur un rootfs que chaque visiteur
# télécharge, et ne servent à rien après le boot : l'initrd embarque ceux dont
# il a besoin pour monter la racine, et le guest ne charge aucun module ensuite
# — pas d'udev, pas de réseau, pas de périphérique à découvrir. `/boot` est
# conservé : le fabricant de systèmes de fichiers y prend le noyau et l'initrd
# avant de créer l'image, et ne pourrait plus les atteindre après.
RUN set -eu; \
    test -s /boot/initrd.img-*; \
    rm -rf /usr/lib/modules /lib/modules

# PostgreSQL 15 (#343, ADR 0056) : le serveur et `psql`, pour les applications qui déclarent
# `adapter: postgresql`. Le cluster n'est PAS ici : il vit sur le disque de données, et le guest ne
# le démarre qu'après l'avoir monté. Même uid et même gid que dans l'étage `outils`, où le datadir
# naît ; même retrait du cluster `main` que crée le postinst.
#
# Le JIT de PostgreSQL ne sert pas (`jit = off`, guest/postgresql-vault.conf) : son module et son
# bitcode sont retirés. libLLVM, dont le paquet dépend pour ce seul module, est retirée aussi —
# elle pèse plus que le serveur, dans un rootfs que chaque visiteur télécharge et garde en mémoire.
# `postgres` ne la charge jamais : seul `llvmjit.so` la lie, et il n'est plus là.
RUN set -eu; \
    groupadd --system --gid 990 postgres; \
    useradd --system --uid 990 --gid 990 --home-dir /var/lib/postgresql --shell /bin/sh postgres; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-15 postgresql-client-15; \
    rm -rf /var/lib/apt/lists/*; \
    pg_dropcluster --stop 15 main 2>/dev/null || true; \
    rm -rf /var/lib/postgresql/15/main /etc/postgresql/15/main; \
    rm -rf /usr/lib/postgresql/15/lib/llvmjit.so /usr/lib/postgresql/15/lib/llvmjit_types.bc \
      /usr/lib/postgresql/15/lib/bitcode; \
    for llvm in $(dpkg-query -W -f '${Package}\n' 'libllvm*' 2>/dev/null); do \
      dpkg --purge --force-depends "$llvm"; \
    done; \
    test "$(id -u postgres)" = 990; \
    ! ldd /usr/lib/postgresql/15/bin/postgres | grep -q 'not found'; \
    /usr/lib/postgresql/15/bin/postgres --version | grep -q '(PostgreSQL) 15\.'

# Ruby et Bundler, repris de l'étage de compilation.
COPY --from=outils /usr/local /usr/local
RUN ldconfig && test "$(ruby -e 'print RUBY_VERSION')" = "3.3.12"

COPY tools/build-reference-image/guest/guest-init.sh /opt/vault/guest-init.sh
COPY tools/build-reference-image/guest/start-app.sh /opt/vault/start-app.sh
COPY tools/build-reference-image/guest/schema-du-volume.sh /opt/vault/schema-du-volume.sh
COPY tools/build-reference-image/guest/serial-bridge.py /opt/vault/serial-bridge.py
COPY tools/build-reference-image/guest/secret-du-coffre.sh /opt/vault/secret-du-coffre.sh
COPY tools/build-reference-image/guest/durabilite-rails.rb /opt/vault/durabilite-rails.rb
COPY tools/build-reference-image/guest/connexions-postgresql.rb tools/build-reference-image/guest/constater-bases-postgresql.rb tools/build-reference-image/guest/preparer-bases-experimentales.rb /opt/vault/
COPY tools/build-reference-image/guest/parametres-applicatifs.py tools/build-reference-image/guest/recevoir-parametres.py tools/build-reference-image/guest/lancer-avec-parametres.py /opt/vault/
COPY tools/build-reference-image/guest/ancre-migrations.py tools/build-reference-image/guest/recevoir-ancre-migrations.py tools/build-reference-image/guest/inventorier-bases-postgresql.rb tools/build-reference-image/guest/planifier-migrations-multiples.rb /opt/vault/
COPY tools/build-reference-image/guest/mesure-memoire.sh /opt/vault/mesure-memoire.sh
COPY tools/build-reference-image/guest/postgresql.sh /opt/vault/postgresql.sh
COPY tools/build-reference-image/guest/postgresql-vault.conf /opt/vault/postgresql.conf
COPY tools/build-reference-image/guest/postgresql-hba.conf /opt/vault/postgresql-hba.conf

# Environnement du guest. Aucune clé, aucun jeton, aucun mot de passe : l'image
# est publique. `SECRET_KEY_BASE` n'est PAS posée ici : `guest-init.sh` la
# fournit au démarrage, tirée par `secret-du-coffre.sh` au premier boot du coffre
# et gardée sur son disque de données (#351, ADR 0055). `RUBYOPT` charge
# `durabilite-rails.rb` dans tout processus Ruby : `synchronous = EXTRA` et
# ActiveStorage `Disk` synchronisé, sans toucher à l'application.
RUN set -eu; \
    chmod +x /opt/vault/guest-init.sh /opt/vault/start-app.sh /opt/vault/schema-du-volume.sh \
      /opt/vault/secret-du-coffre.sh; \
    mkdir -p /app /var/log; \
    { \
      echo 'export RAILS_ENV=production'; \
      echo 'export RACK_ENV=production'; \
      echo 'export BUNDLE_GEMFILE=/app/Gemfile'; \
      echo 'export BUNDLE_PATH=/app/vendor/bundle'; \
      echo 'export BUNDLE_FROZEN=true'; \
      echo 'export BUNDLE_FORCE_RUBY_PLATFORM=true'; \
      echo 'export VAULT_DATABASE_PATH=/app/var/db/vault.sqlite3'; \
      echo 'export VAULT_STORAGE_ROOT=/app/var/storage'; \
      echo 'export LOG_LEVEL=info'; \
      echo 'export PORT=3000'; \
      echo 'export TZ=UTC'; \
      echo 'export WEB_CONCURRENCY=0'; \
      echo 'export RAILS_MAX_THREADS=2'; \
      echo 'export RUBYOPT=-r/opt/vault/durabilite-rails.rb'; \
      echo '# PostgreSQL (#343, ADR 0056) : le paquet dit sa base ; Rails reçoit la connexion de l outil.'; \
      echo 'if [ "$(cat /app/db/.vault-base-de-donnees 2>/dev/null)" = postgresql ]; then'; \
      echo '  export DATABASE_URL="$(sh /opt/vault/postgresql.sh url)"'; \
      echo 'fi'; \
      echo 'if [ -f /run/vault-bases-experimentales.env ]; then'; \
      echo '  . /run/vault-bases-experimentales.env'; \
      echo '  export RUBYOPT="$RUBYOPT -r/opt/vault/connexions-postgresql.rb"'; \
      echo 'fi'; \
    } > /opt/vault/env.sh

########################################################################
# Étage `assets` : la PRÉCOMPILATION des assets, en amd64 (#351, ADR 0055).
########################################################################
#
# Une application conventionnelle sert un CSS et un JS COMPILÉS : `assets:precompile` (Propshaft ou
# Sprockets) les dépose dans `public/assets`, et Tailwind (`tailwindcss-rails`) n'existe qu'une fois
# son CSS construit. Sans ce geste, la page s'affichait sans aucun style. Or `tailwindcss-ruby` ne
# publie AUCUN exécutable i386 : la compilation se fait donc ici, en amd64, et le paquet i386 ne reçoit
# que le résultat — du CSS et du JS ordinaires, indépendants de l'architecture. C'est le mécanisme de
# RailsBox (`tools/build-v86-image/assets-amd64.Dockerfile`, même propriétaire, MIT), sans sa chaîne
# npm : une application qui exige Node pour ses assets n'est pas encore couverte.
#
# L'image est celle que `sources.json` épingle déjà pour les épreuves de l'application. Une source
# sans pipeline d'assets (ni Propshaft, ni Sprockets dans son verrou) n'installe rien ici : la
# référence n'en a pas. Les assets compilés vont dans le PAQUET : c'est du code, pas des données.
FROM --platform=linux/amd64 ruby:3.3.12-slim-bookworm@sha256:41120b37f3a8147ae5dbca5020b5be4dafaa8ffa589ee539d184dad0ba0b5ae5 AS assets
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 RAILS_ENV=production RACK_ENV=production \
    BUNDLE_WITHOUT=development:test BUNDLE_FROZEN=false
WORKDIR /assets
COPY --from=application Gemfile Gemfile.lock ./
RUN set -eu; \
    mkdir -p public/assets; \
    if grep -Eq '^    (propshaft|sprockets) \(' Gemfile.lock; then \
      apt-get update; \
      apt-get install -y --no-install-recommends build-essential pkg-config git \
        libyaml-dev libsqlite3-dev libpq-dev libxml2-dev libxslt1-dev; \
      rm -rf /var/lib/apt/lists/*; \
      bundle install; \
    else \
      echo "[assets] aucun pipeline d'assets dans le verrou : rien à compiler"; \
    fi
COPY --from=application . ./
RUN set -eu; \
    mkdir -p public/assets app/assets/builds; \
    if grep -Eq '^    (propshaft|sprockets) \(' Gemfile.lock; then \
      SECRET_KEY_BASE_DUMMY=1 ruby bin/rails assets:precompile; \
      rm -f tmp/local_secret.txt; \
      echo "[assets] $(find public/assets -type f | wc -l) fichiers compilés"; \
    fi

########################################################################
# Étage `disque-app` : le PAQUET applicatif et sa GRAINE de données.
########################################################################
#
# Depuis #236 (ADR 0041), cet étage produit DEUX arbres, et non plus un disque unique :
#
#   /app     le CODE — arbre de l'application, bundle i386, cache Bootsnap chaud. Il devient le
#            PAQUET : partition 2 du disque système, montée en lecture-écriture ÉPHÉMÈRE.
#   /graine  les DONNÉES à la naissance — base SQLite migrée et vide, `storage/` vide, marqueur de
#            schéma. Elle devient le volume `application` du coffre, et elle seule survit au boot
#            à froid.
#
# La source est un CONTEXTE DE CONSTRUCTION NOMMÉ (`--build-context application=<dossier>`) : une
# application extérieure au dépôt entre ainsi dans la construction sans être copiée dans l'arbre, et
# le contexte principal reste la racine du dépôt.
FROM outils AS disque-app

ENV RAILS_ENV=production \
    RACK_ENV=production \
    BUNDLE_GEMFILE=/app/Gemfile \
    BUNDLE_PATH=/app/vendor/bundle \
    BUNDLE_FROZEN=true \
    BUNDLE_FORCE_RUBY_PLATFORM=true \
    VAULT_DATABASE_PATH=/app/var/db/vault.sqlite3 \
    VAULT_STORAGE_ROOT=/app/var/storage \
    PORT=3000 \
    TZ=UTC

WORKDIR /app

# Couche de gemmes séparée du reste de l'application : elle n'est reconstruite
# que si le verrou change, ce qui économise la compilation de nokogiri et de
# sqlite3 à chaque itération sur le code Rails.
COPY --from=application Gemfile Gemfile.lock ./
# Le verrou d'une application conventionnelle ne connaît souvent que `x86_64-linux` : Bundler refuse
# alors d'installer pour le guest i386 (#351). La plateforme `ruby` y est AJOUTÉE, dans la copie
# seulement — le geste de RailsBox (`tools/build-v86-image/base/app.Dockerfile`, MIT), qui ajoute
# `x86-linux ruby`. `ruby` suffit ici : `BUNDLE_FORCE_RUBY_PLATFORM` compile chaque gemme depuis ses
# sources, c'est la seule plateforme que Bundler consulte, et la référence tourne sous ce verrou-là.
# Un verrou qui la porte déjà n'est pas réécrit. Le verrou augmenté est GARDÉ : `COPY . ./` remettra
# celui de l'application, et le guest exige (`BUNDLE_FROZEN`) celui qui a servi à l'installation.
RUN set -eu; \
    BUNDLE_FROZEN=false linux32 bundle lock --add-platform ruby; \
    mkdir -p /opt/vault-verrou; \
    cp Gemfile.lock /opt/vault-verrou/Gemfile.lock; \
    linux32 bundle install; \
    linux32 bundle clean --force

COPY --from=application . ./
RUN cp /opt/vault-verrou/Gemfile.lock Gemfile.lock && rm -rf /opt/vault-verrou
# Les assets compilés par l'étage amd64 (#351) : du code, versé dans le PAQUET. `app/assets/builds`
# aussi, comme RailsBox : Propshaft y relit au rendu la liste des feuilles de `stylesheet_link_tag
# :app`, et le CSS de Tailwind, compilé mais absent de cette liste, n'était jamais lié par la page.
COPY --from=assets /assets/public/assets public/assets
COPY --from=assets /assets/app/assets/builds app/assets/builds

# Un SECRET dans la source arrête la construction ICI aussi, et pas seulement dans
# `verify-pinning.mjs` : une application extérieure n'est pas dans l'arbre du dépôt, et son
# `master.key` finirait dans une image publiée sous une adresse immuable que tout visiteur
# télécharge. Le `secret_key_base` se dérive d'une chaîne publique, comme celui de la référence.
#
# La garde cherche des MOTIFS, non une liste fermée (revue de sécurité de la PR #237, constat 2) :
# une application Rails a une clé par ENVIRONNEMENT, et `config/credentials/staging.key` traversait
# les trois chemins énumérés. C'est la SECONDE barrière — `tools/paquet/fabriquer-paquet.mjs` refuse
# déjà avant le premier `docker build`, sur la liste des fichiers qui entrent réellement —, et deux
# barrières valent mieux qu'une pour ce qui ne se rattrape pas une fois publié.
#
# `vendor/bundle` est ÉCARTÉ de la recherche (#351) : il ne vient pas de la source — `vendor` n'entre
# jamais dans l'arbre filtré (`exclusions-de-la-source.mjs`) —, il est écrit par `bundle install`
# depuis rubygems.org. Les gemmes publiques y portent leurs certificats publics et leurs clés de test
# (`net-ssh-public_cert.pem`, `capybara/spec/fixtures/key.pem`) : la garde refusait toute application
# qui dépend de Kamal ou de Capybara, c'est-à-dire toute application `rails new`.
# `/app/vendor/bundle` est ÉLAGUÉ (#343) : il ne vient pas de la source — `vendor/` en est exclu par
# `exclusions-de-la-source.mjs` — mais de `bundle install`, depuis le verrou. La gemme `pg` y dépose
# les certificats PUBLICS de signature de ses auteurs (`certs/*.pem`), que le motif prenait pour
# des secrets : toute application PostgreSQL était refusée.
RUN set -eu; \
    trouves="$( \
      find /app -path /app/vendor/bundle -prune -o -type f \( \
        -path '/app/config/master.key' \
        -o -path '/app/config/credentials.yml.enc' \
        -o -path '/app/config/credentials/*.key' \
        -o -path '/app/config/credentials/*.yml.enc' \
        -o -name '.env' -o -name '.env.*' \
        -o -name '*.pem' -o -name '*.p12' -o -name '*.pfx' -o -name '*.jks' \
        -o -name 'id_rsa' -o -name 'id_dsa' -o -name 'id_ecdsa' -o -name 'id_ed25519' \
      \) -print)"; \
    if [ -n "$trouves" ]; then \
      echo "REFUS : la source porte un ou des secrets :" >&2; \
      echo "$trouves" >&2; \
      exit 1; \
    fi

# La base est migrée ICI, à la construction : la graine naît DÉJÀ migrée, et le guest n'a aucune
# migration à jouer au premier boot. L'INVARIANT de l'application de référence est créé dans la
# foulée — c'est la condition d'une preuve de persistance après boot à froid —, et seulement pour
# elle : une application extérieure n'a pas de `bin/vault-fixture`, et la garde le dit.
#
# La garde teste la PRÉSENCE (`-f`), pas le bit d'exécution : `bin/vault-fixture` est commité en
# 100644, il est invoqué par `ruby bin/vault-fixture`, et un `-x` était vrai sous Docker Desktop
# (Windows) et faux sur un exécutant Linux — l'invariant n'y était alors pas créé, et le boot de la
# recette rendait 404 sur /vault/invariant. Constat de la CI de la PR #237.
#
# `db:prepare`, et non `db:migrate` (#351) : c'est la convention de Rails pour une base NEUVE, et la
# graine en est une. Pour chaque base de l'environnement, il crée, charge le schéma (`schema.rb`,
# `cache_schema.rb`, `queue_schema.rb`, `cable_schema.rb`) ou joue les migrations s'il n'y en a pas,
# puis joue `db/seeds.rb` — une seule fois, puisque la base vient de naître. Les bases `cache`, `queue`
# et `cable` de Rails 8 naissaient vides. Au BOOT, une montée de schéma (ADR 0042,
# `schema-du-volume.sh`) joue `db:migrate`, et jamais les graines : un coffre existant n'est pas
# rensemencé.
#
# La construction charge Rails en production, et Rails exige alors un `secret_key_base` dès son
# initialisation (ActiveStorage y construit son vérificateur de messages) : `ArgumentError: Missing
# secret_key_base` arrêtait ici toute application qui ne le dérive pas elle-même (#351). Celui du
# coffre n'existe pas encore — il naît au premier boot (`secret-du-coffre.sh`). La construction prend
# donc le geste que Rails prévoit pour elle, et que son propre `Dockerfile` emploie pour
# `assets:precompile` : `SECRET_KEY_BASE_DUMMY`, une valeur JETABLE écrite dans
# `tmp/local_secret.txt`, retirée à la fin de l'étage Bootsnap. RailsBox pose de même une valeur
# jetable à la construction (`app.Dockerfile`). Une application qui fixe sa propre valeur n'en est
# pas affectée : la référence la garde.
#
# `storage/` DEVIENT LE DISQUE DE DONNÉES (#351, ADR 0055). Une application Rails conventionnelle y
# range TOUT ce qu'elle doit garder : ses bases SQLite (`storage/production.sqlite3`, et les bases
# `cache`, `queue` et `cable` de Rails 8) et les fichiers d'ActiveStorage `Disk`. Sous `/app`, c'était
# ÉPHÉMÈRE : perdu au boot à froid, sans erreur. `storage` est donc, dans le PAQUET, un lien vers
# `var/storage` — le disque de données, monté sur `/app/var` dans le guest —, et ce que la source y
# portait (`.keep`) y est déplacé. Un lien de RÉPERTOIRE, et non un lien par base ni une
# `DATABASE_URL` : le journal et le `-wal` de SQLite naissent à côté de la base, donc sur le même
# disque, et une `DATABASE_URL` ne couvre que la base primaire. La référence range déjà tout sous
# `var/` : le lien ne lui change rien.
#
# `durabilite-rails.rb` (chargé par `RUBYOPT`) pose `synchronous = EXTRA` et synchronise ActiveStorage
# `Disk` ; `verifier-durabilite.rb` CONSTATE, base par base, que tout vit sous `/app/var` avec
# `synchronous = 3`, et refuse la fabrication sinon.
COPY tools/build-reference-image/guest/durabilite-rails.rb tools/build-reference-image/guest/verifier-durabilite.rb /opt/vault/
#
# La BASE vient de ce que l'application déclare (#343, ADR 0056) : `tools/paquet/base-de-donnees.mjs`
# lit `adapter:` dans la production de `config/database.yml` et la passe ici. Pour `postgresql`, le
# cluster naît dans /app/var/pg — donc dans la graine — par le MÊME script que le guest utilise au
# boot : initdb avec sommes de contrôle, réglages relus par SHOW, migrations par le DATABASE_URL de
# l'outil, puis arrêt `fast` (checkpoint écrit : la graine porte un cluster cohérent, sans reprise
# à jouer au premier boot). Repris de RailsBox (base/app.Dockerfile), durci par ADR 0056.
ARG BASE_DE_DONNEES=sqlite3
# Réservé aux essais de fabrication ; l'import normal refuse encore les schémas secondaires.
ARG VAULT_EXPERIENCE_BASES_SECONDAIRES=""
ARG VAULT_EXPERIENCE_VARIABLES=""
COPY tools/build-reference-image/guest/postgresql.sh /opt/vault/postgresql.sh
COPY tools/build-reference-image/guest/connexions-postgresql.rb tools/build-reference-image/guest/inventorier-bases-postgresql.rb /opt/vault/
COPY tools/build-reference-image/guest/postgresql-vault.conf /opt/vault/postgresql.conf
COPY tools/build-reference-image/guest/postgresql-hba.conf /opt/vault/postgresql-hba.conf
RUN set -eu; \
    export SECRET_KEY_BASE_DUMMY=1; \
    export RUBYOPT=-r/opt/vault/durabilite-rails.rb; \
    if [ -n "$VAULT_EXPERIENCE_BASES_SECONDAIRES" ]; then \
      test "$BASE_DE_DONNEES" = postgresql; \
      VAULT_BASES_SECONDAIRES="$VAULT_EXPERIENCE_BASES_SECONDAIRES"; export VAULT_BASES_SECONDAIRES; \
      RUBYOPT="$RUBYOPT -r/opt/vault/connexions-postgresql.rb"; export RUBYOPT; \
      linux32 ruby -e 'exit 0'; \
    fi; \
    case "$BASE_DE_DONNEES" in \
      sqlite3 | postgresql) ;; \
      *) echo "REFUS : base de données inconnue : $BASE_DE_DONNEES" >&2; exit 1 ;; \
    esac; \
    mkdir -p var/db var/storage tmp/pids log; \
    if [ -n "$VAULT_EXPERIENCE_VARIABLES" ]; then \
      test ! -e /app/db/.vault-variables.json; \
      linux32 ruby -rjson -e 'v=ARGV.fetch(0).split(",",-1); interdits=%w[PATH HOME SHELL ENV BASH_ENV RUBYOPT RUBYLIB GEM_HOME GEM_PATH DATABASE_URL SECRET_KEY_BASE PORT PYTHONPATH PYTHONHOME]; prefixes=%w[VAULT_ LD_ DYLD_ BUNDLE_ PG RUBY_ RAILS_ GEM_ PYTHON OPENSSL_]; abort "variables invalides" unless v.length <= 32 && v.uniq == v && v.all? { |n| /\A[A-Z][A-Z0-9_]{0,63}\z/.match?(n) && !interdits.include?(n) && !prefixes.any? { |p| n.start_with?(p) } && !n.end_with?("_DATABASE_URL") }; File.write("/app/db/.vault-variables.json",JSON.generate(v))' "$VAULT_EXPERIENCE_VARIABLES"; \
    fi; \
    if [ -d storage ] && [ ! -L storage ]; then cp -a storage/. var/storage/; rm -rf storage; fi; \
    ln -sfn var/storage storage; \
    if [ "$BASE_DE_DONNEES" = postgresql ]; then \
      sh /opt/vault/postgresql.sh preparer; \
      DATABASE_URL="$(sh /opt/vault/postgresql.sh url)"; \
      export DATABASE_URL; \
      sh /opt/vault/postgresql.sh verifier; \
    fi; \
    linux32 ruby bin/rails db:prepare; \
    if [ -f bin/vault-fixture ]; then \
      linux32 ruby bin/vault-fixture create; \
      linux32 ruby bin/vault-fixture create; \
      linux32 ruby bin/vault-fixture verify --json > /app/var/invariant-a-la-construction.json; \
    else \
      echo "[disque-app] pas de bin/vault-fixture : application extérieure, aucun invariant"; \
    fi; \
    linux32 ruby bin/rails runner /opt/vault/verifier-durabilite.rb; \
    if [ "$BASE_DE_DONNEES" = postgresql ]; then \
      if [ -n "$VAULT_EXPERIENCE_BASES_SECONDAIRES" ]; then \
        test ! -e /app/db/.vault-inventaire.json; \
        noms=$(printf '%s' "$VAULT_BASES_SECONDAIRES" | tr ',' ' '); \
        linux32 ruby /opt/vault/inventorier-bases-postgresql.rb primary $noms > /app/db/.vault-inventaire.json; \
      fi; \
      sh /opt/vault/postgresql.sh arreter; \
      echo "[disque-app] cluster PostgreSQL : $(du -sh var/pg | cut -f1)"; \
    fi; \
    rm -rf log/*.log

# Pré-chauffage du cache Bootsnap (`config/boot.rb`). Les étapes ci-dessus l'ont
# déjà rempli en passant — elles chargent toutes `config/environment` —, mais on
# ne laisse pas un cache dépendre d'un effet de bord : cette ligne le remplit
# EXPLICITEMENT, et le `test` échoue si le cache est resté vide. Un cache muet
# serait le pire des deux mondes : le coût du disque sans le gain du boot.
#
# Le cache reste dans l'image (il n'est plus effacé avec les journaux) : c'est
# tout l'intérêt. Le premier boot chez l'utilisateur LIT un cache complet au lieu
# de recompiler ~90 gemmes sur un i386 émulé.
# Ce qui est chauffé est ce que le guest charge SOUS Bootsnap, et rien d'autre :
# `config.ru` charge `config/boot.rb` puis l'application. Bundler, Rack et Puma
# sont chargés AVANT par `bundle exec puma`, donc hors de portée du cache — les
# chauffer ne servirait à rien. Un lanceur mono-processus les y ferait entrer ;
# #66 l'a construit et mesuré, sans pouvoir établir de gain (voir
# `docs/quality-attributes.md`, § « Accélération du boot Rails »).
RUN set -eu; \
    if [ -n "$VAULT_EXPERIENCE_BASES_SECONDAIRES" ]; then \
      VAULT_BASES_SECONDAIRES="$VAULT_EXPERIENCE_BASES_SECONDAIRES"; export VAULT_BASES_SECONDAIRES; \
      RUBYOPT=-r/opt/vault/connexions-postgresql.rb; export RUBYOPT; \
      DATABASE_URL="$(sh /opt/vault/postgresql.sh url)"; export DATABASE_URL; \
    fi; \
    SECRET_KEY_BASE_DUMMY=1 linux32 ruby -e 'require "./config/environment"'; \
    rm -f tmp/local_secret.txt; \
    test -d tmp/cache/bootsnap; \
    echo "cache Bootsnap : $(du -sh tmp/cache | cut -f1), $(find tmp/cache -type f | wc -l) fichiers"

# SÉPARATION du code et des données, DERNIER geste : `/app/var` devient `/graine`, et `/app` garde
# un point de montage vide. Le guest montera la graine — devenue le volume du coffre — sur
# `/app/var`, et le paquet, lui, est éphémère.
#
# Le MARQUEUR de schéma est posé DEUX fois (#236 T2, ADR 0042) : dans la GRAINE, où il voyage avec
# les données et suit leurs migrations, et dans le PAQUET (/app/db/.vault-schema), où il dit le
# schéma que ce code attend. `schema-du-volume.sh` les compare au boot, avant Rails.
ARG SCHEMA_DE_L_APPLICATION=inconnu
# Le schéma est VALIDÉ ici aussi (revue de sécurité de la PR #249, constat 3) : quatorze chiffres au
# plus, sans zéro de tête — la forme que le guest compare en `dash` sans déborder.
RUN set -eu; \
    case "$SCHEMA_DE_L_APPLICATION" in \
      '' | *[!0-9]* | 0?*) echo "REFUS : schéma invalide : $SCHEMA_DE_L_APPLICATION" >&2; exit 1 ;; \
    esac; \
    test "${#SCHEMA_DE_L_APPLICATION}" -le 14; \
    if [ -n "$VAULT_EXPERIENCE_BASES_SECONDAIRES" ]; then \
      linux32 ruby -rjson -e 'abort "schema principal incoherent" unless JSON.parse(File.read(ARGV[0])).fetch("schemas").fetch("primary") == ARGV[1]' /app/db/.vault-inventaire.json "$SCHEMA_DE_L_APPLICATION"; \
    fi; \
    mv /app/var /graine; \
    if [ -n "$VAULT_EXPERIENCE_BASES_SECONDAIRES" ]; then \
      test ! -e /graine/.vault-inventaire.json; \
      cp /app/db/.vault-inventaire.json /graine/.vault-inventaire.json; \
      chmod 600 /graine/.vault-inventaire.json; \
    fi; \
    mkdir -p /app/var /app/log /app/tmp/pids; \
    printf '%s\n' "$SCHEMA_DE_L_APPLICATION" > /graine/.vault-schema; \
    mkdir -p /app/db; \
    printf '%s\n' "$SCHEMA_DE_L_APPLICATION" > /app/db/.vault-schema; \
    printf '%s\n' "$BASE_DE_DONNEES" > /app/db/.vault-base-de-donnees; \
    echo "[disque-app] paquet $(du -sh /app | cut -f1), graine $(du -sh /graine | cut -f1), schéma $SCHEMA_DE_L_APPLICATION"
