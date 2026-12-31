#!/bin/sh
# Le noyau appelle cette sonde comme PID 1 après le montage de la racine.
exec >/dev/ttyS0 2>&1

uname -m
if [ ! -r /proc/cpuinfo ]; then
  mount -t proc proc /proc
fi
grep -m 1 '^flags' /proc/cpuinfo
/usr/local/bin/ruby -v
if ! /usr/local/bin/ruby -rrbconfig -rrubygems -rzlib -rpsych -ropenssl -e '
  abort "Taille de pointeur inattendue" unless [0].pack("J").bytesize == 4
  abort "Plateforme inattendue" unless Gem::Platform.local.cpu == "x86"
  puts "ABI : #{RbConfig::CONFIG.fetch("ruby_version")}"
  puts "Plateforme : #{Gem::Platform.local}"
  puts "ESSAI_RUBY_OK #{RUBY_VERSION}"
'; then
  echo "ESSAI_RUBY_ECHEC"
fi

# Le banc arrête la VM après lecture du résultat série.
exec sleep infinity
