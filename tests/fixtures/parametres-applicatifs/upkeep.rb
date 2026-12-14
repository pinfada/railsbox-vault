# L'initialiseur lit la valeur une seule fois, comme une configuration chargée
# au démarrage de Rails. Le témoin HTML ne rend que son empreinte.
require "digest"

mot_de_passe = ENV["UPKEEP_PASSWORD"]
if mot_de_passe&.match?(/\A[0-9a-f]{64}\z/)
  Rails.application.config.x.empreinte_upkeep = Digest::SHA256.hexdigest(mot_de_passe)
end

certificat = ENV["CERTIFICAT_TRANSPORT"]
if certificat
  # Le témoin essaie les deux flux pour éprouver leur suppression dans le guest.
  puts certificat
  warn certificat
  Rails.application.config.x.empreinte_certificat = Digest::SHA256.hexdigest(certificat)
end
