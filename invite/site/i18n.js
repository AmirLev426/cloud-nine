'use strict';
// French for every page. English lives in the HTML itself; EN below only holds strings that JS sets.
window.CN_FR = {
  skip: 'Aller au contenu', navHome: 'Accueil', navSetup: 'Commencer', navHelp: 'Aide', navPrivacy: 'Confidentialité', navPlayer: 'Ouvrir le lecteur',
  about: 'Sur invitation. Tenu par un ami, pas par une entreprise.',
  // home
  homeH: 'La musique qui reste à toi',
  homeP: 'Cloud Nine est une bibliothèque musicale privée, partagée entre quelques amis. Écoute sur ton téléphone ou ton ordi, et télécharge ce que tu veux pour le garder.',
  homeCta: 'Commencer',
  whyH: 'Ce qui change',
  free: 'Gratuit', freeD: 'Sans abonnement ni carte. Ça tourne sur l’ordinateur d’un ami, pas chez une entreprise.',
  offline: 'Hors ligne', offlineD: 'Télécharge albums et playlists sur ton téléphone. Ils se lisent sans connexion.',
  noads: 'Sans pub', noadsD: 'Rien entre les titres, et personne ne revend ce que tu écoutes.',
  yours: 'À toi', yoursD: 'Les titres sont de vrais fichiers sur l’ordinateur d’un ami, partagés entre gens qui se connaissent. Aucun store ni aucune entreprise ne peut les retirer.',
  artists: 'Artistes', artistsD: 'Les chansons ne se font pas toutes seules. La page de chaque artiste mène à l’endroit où acheter sa musique, pour qu’il soit payé.',
  joinH: 'Comment entrer', joinP: 'Cloud Nine fonctionne sur invitation : il n’y a pas de page d’inscription.',
  j1: 'Reçois une invitation', j1b: 'La personne qui gère Cloud Nine t’envoie par e-mail un lien personnel avec tes identifiants.',
  j2: 'Installe une appli de musique', j2b: 'Shelv Player sur iPhone, Ultrasonic sur Android, ou simplement un navigateur sur ordinateur.',
  j3: 'Connecte-toi', j3b: 'Entre l’adresse du serveur, ton identifiant et ton mot de passe.', j3cta: 'Guide pas à pas',
  // setup
  setupH: 'Commencer', setupP: 'Environ trois minutes. Choisis ton appareil et suis les étapes.', pc: 'Ordinateur',
  loginH: 'Tes identifiants', loginHint: 'Ton identifiant et ton mot de passe sont dans ton e-mail d’invitation.',
  server: 'Adresse du serveur', user: 'Identifiant', pass: 'Mot de passe', copy: 'Copier',
  i1: 'Installe Shelv Player', i1b: 'Elle est gratuite sur l’App Store. Cherche « Shelv ».',
  i2: 'Ajoute le serveur', i2b: 'Ouvre Shelv et ajoute un serveur. Colle l’adresse du serveur, puis ton identifiant et ton mot de passe.',
  i3: 'Télécharge pour garder', i3b: 'Touche la flèche de téléchargement sur un album ou une playlist. Ça se lit ensuite sans internet.',
  a1: 'Installe Ultrasonic', a1b: 'Elle est gratuite sur le Play Store et F-Droid. Cherche « Ultrasonic ».',
  a2: 'Ajoute le serveur', a2b: 'Ouvre Ultrasonic et ajoute un serveur. Colle l’adresse du serveur, puis ton identifiant et ton mot de passe.',
  a3: 'Télécharge pour garder', a3b: 'Appui long sur un album, puis Télécharger. Ça se lit ensuite sans internet.',
  c1: 'Ouvre le lecteur', c1b: 'Il marche dans n’importe quel navigateur. Connecte-toi avec ton identifiant et ton mot de passe.',
  c2: 'Tu préfères une appli ?', c2b: 'Feishin est gratuite sur Windows, macOS et Linux. Ajoute le serveur avec les trois mêmes infos.',
  addH: 'Ajouter de la musique', addP: 'Il manque quelque chose ? Ta page musique utilise les mêmes identifiants.',
  add1: 'Cherche n’importe quel titre ou album et télécharge-le dans la bibliothèque.',
  add2: 'Ouvre Monitor et colle le lien d’une playlist publique Spotify, Deezer ou YouTube Music. Elle se synchronise toute seule.',
  addCta: 'Ouvrir ma page musique',
  // help
  helpH: 'Aide', helpP: 'Réponses rapides. Toujours bloqué(e) ? Réponds à ton e-mail d’invitation.',
  q1: 'J’ai oublié mon mot de passe', q1a: 'Réponds à ton e-mail d’invitation. Tu recevras un nouveau lien personnel avec un nouveau mot de passe.',
  q2: 'L’appli n’arrive pas à se connecter', q2a: 'Vérifie que l’adresse du serveur commence par https:// et ne finit pas par un espace. Si ça ne marche toujours pas, le serveur est peut-être éteint un moment : réessaie plus tard.',
  q3: 'Il manque un titre ou un album', q3a: 'Ajoute-le toi-même depuis ta page musique : cherche-le et télécharge-le. Il apparaît dans ton appli quelques minutes après.',
  q4: 'Quelle appli utiliser ?', q4a: 'Shelv Player sur iPhone, Ultrasonic sur Android, et le lecteur web ou Feishin sur ordinateur. Toute appli compatible avec les serveurs Subsonic marche aussi.',
  q5: 'Je peux utiliser plusieurs appareils ?', q5a: 'Oui. Connecte-toi avec les mêmes identifiants partout. Tes playlists et favoris te suivent.',
  q6: 'Je peux partager mes identifiants ?', q6a: 'Évite : il n’y a que quelques places. Demande à la personne qui t’a invité(e) d’envoyer une invitation à ton ami(e).',
  q7: 'Télécharger, ça consomme mon forfait ?', q7a: 'Oui, comme tout téléchargement. Télécharge en Wi-Fi, puis écoute hors ligne gratuitement.',
  // privacy
  privH: 'Confidentialité', privP: 'En bref : rien n’est vendu, rien ne te piste.',
  pv1: 'Ce site', pv1a: 'Pas de cookies, pas de pub, pas de statistiques. Tous les fichiers viennent de ce serveur ; rien ne se charge depuis d’autres sites.',
  pv2: 'Ton lien d’invitation', pv2a: 'Tes identifiants voyagent après le # du lien. Les navigateurs n’envoient jamais cette partie à un serveur, et la page l’efface de la barre d’adresse dès qu’elle l’a lue.',
  pv3: 'Le serveur de musique', pv3a: 'Il garde ton compte, tes playlists, tes favoris et ce que tu as écouté, pour que tes applis puissent les afficher. Seule la personne qui gère Cloud Nine peut le voir. Ce n’est partagé avec personne.',
  pv4: 'Téléchargements', pv4a: 'Quand tu ajoutes un titre, le serveur le récupère sur des services comme YouTube ou Deezer. Ils voient le serveur, pas toi.',
  pv5: 'Sur ton appareil', pv5a: 'Ce site retient ta langue et le réglage du son. Tes identifiants restent dans l’onglet ouvert seulement, et sont oubliés quand tu le fermes.',
  // invitation
  tease: 'Une invitation t’attend', hint: 'Touche pour ouvrir',
  title: 'Tu as été choisi(e)', inviteP: 'Ta place est prête. Voici comment entrer.',
  inviteCta: 'Installer l’appli', inviteMore: 'C’est quoi, Cloud Nine ?', private: 'Garde cette page pour toi : elle montre ton mot de passe.',
  // set by JS
  copied: 'Copié', selected: 'Sélectionné', yours: 'Prêts à copier.', mute: 'Couper le son', unmute: 'Remettre le son', langSwitch: 'English',
};
window.CN_EN = { copy: 'Copy', copied: 'Copied', selected: 'Selected', yours: 'Ready to copy.', mute: 'Mute sound', unmute: 'Turn sound on', langSwitch: 'Français' };
