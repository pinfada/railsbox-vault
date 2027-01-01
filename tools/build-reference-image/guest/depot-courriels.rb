# frozen_string_literal: true

module VaultEnvironnement
  # Un transport Mail qui ne garde que le texte et les quelques champs utiles à la lecture.
  class DepotCourriels
    NOMBRE_MAX = 20
    DESTINATAIRES_MAX = 5
    TEXTE_MAX = 16 * 1024
    CHAMP_MAX = 1024
    ENCODAGE_MAX = 64 * 1024
    NOM_DE_MESSAGE = /\A[0-9]{20}-[0-9a-f]{32}\.json\z/

    attr_reader :settings

    def initialize(settings)
      @settings = settings
    end

    def deliver!(message)
      require "securerandom"

      courriel = self.class.projeter(message)
      dossier = settings.fetch(:location, VaultEnvironnement::COURRIER)

      self.class.avec_verrou(dossier) do
        noms = Dir.children(dossier).grep(NOM_DE_MESSAGE).sort
        numero = noms.last.to_i + 1
        retires = [noms.size - NOMBRE_MAX + 1, 0].max
        courriel[:anciens_retires] = retires

        nom = format("%020d-%s.json", numero, SecureRandom.hex(16))
        self.class.publier(dossier, nom, self.class.encoder(courriel)) do
          noms.first(retires).each { |ancien| File.unlink(File.join(dossier, ancien)) }
        end
      end
      Mail::TestMailer.deliveries << message if settings[:test]
    end

    # Le verrou du dossier sérialise aussi deux processus Puma.
    def self.avec_verrou(dossier)
      File.open(dossier, File::RDONLY | File::NOFOLLOW) do |verrou|
        raise Errno::ENOTDIR, dossier unless verrou.stat.directory?

        verrou.flock(File::LOCK_EX)
        yield
      end
    end

    # L'appelant tient le verrou. Seuls les fichiers renommés sont lisibles.
    def self.publier(dossier, nom, contenu)
      provisoire = File.join(dossier, ".depot")
      File.open(provisoire, File::WRONLY | File::CREAT | File::TRUNC | File::NOFOLLOW, 0o600) do |fichier|
        fichier.write(contenu)
      end
      yield if block_given?
      File.rename(provisoire, File.join(dossier, nom))
    end

    def self.projeter(message)
      retraits = []
      exp = Array(message.from)
      retraits << "expediteur" if exp.size > 1
      adresses = Array(message.to) + Array(message.cc) + Array(message.bcc)
      retraits << "destinataires" if adresses.size > DESTINATAIRES_MAX
      retraits << "pieces_jointes" if message.attachments.any?

      {
        expediteur: borner(exp.first, CHAMP_MAX, retraits, "expediteur"),
        destinataires: adresses.first(DESTINATAIRES_MAX).map { |adresse| borner(adresse, CHAMP_MAX, retraits, "destinataires") },
        objet: borner(message.subject, CHAMP_MAX, retraits, "objet"),
        texte: borner(texte_du_message(message, retraits), TEXTE_MAX, retraits, "texte"),
        retraits: retraits.uniq
      }
    rescue StandardError
      # Certaines erreurs de décodage de Mail incluent le contenu fautif. Ne rien journaliser.
      { expediteur: "", destinataires: [], objet: "", texte: "", retraits: ["message_malforme"] }
    end

    def self.borner(valeur, limite, retraits, champ)
      source = valeur.to_s
      texte = source.encode(Encoding::UTF_8)
      unless texte.valid_encoding?
        retraits << champ
        texte = texte.scrub
      end
      return texte if texte.bytesize <= limite

      retraits << champ
      texte.byteslice(0, limite).scrub("")
    rescue EncodingError
      retraits << champ
      borner(source.encode(Encoding::UTF_8, invalid: :replace, undef: :replace), limite, retraits, champ)
    end

    def self.texte_du_message(message, retraits)
      if message.multipart?
        texte = partie_visible(message.text_part)
        html = partie_visible(message.html_part)
      else
        texte = message if message.mime_type == "text/plain" || message.mime_type.nil?
        html = message if message.mime_type == "text/html"
      end
      retraits << "html" if html
      return texte.decoded if texte
      if html
        texte = texte_du_html(html.decoded)
        retraits << "contenu" if texte.strip.empty?
        return texte
      end

      retraits << "contenu"
      ""
    end

    def self.partie_visible(partie)
      partie unless partie&.attachment?
    end

    def self.texte_du_html(html)
      require "nokogiri"

      document = Nokogiri::HTML.fragment(html.encode(Encoding::UTF_8))
      document.css("script, style").remove
      document.css("a[href]").each do |lien|
        lien.add_child(Nokogiri::XML::Text.new(" (#{lien["href"]})", document.document))
      end
      document.css("br, p, div, li, tr, h1, h2, h3, h4, h5, h6").each do |bloc|
        bloc.add_next_sibling(Nokogiri::XML::Text.new("\n", document.document))
      end
      document.text
    end

    def self.encoder(courriel)
      require "json"

      contenu = JSON.generate(courriel)
      return contenu if contenu.bytesize <= ENCODAGE_MAX

      courriel[:retraits] |= ["encodage"]
      # Objet et adresses bornés tiennent seuls, même avec six octets par caractère échappé.
      while contenu.bytesize > ENCODAGE_MAX
        courriel[:texte] = courriel[:texte].byteslice(0, courriel[:texte].bytesize / 2).scrub("")
        contenu = JSON.generate(courriel)
      end
      contenu
    end
  end
end
