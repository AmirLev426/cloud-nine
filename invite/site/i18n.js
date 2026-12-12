'use strict';
// French for every page. English lives in the HTML itself; EN below only holds strings that JS sets.
window.CN_FR = {
  skip: 'Aller au contenu', navHome: 'Accueil', navSetup: 'Commencer', navHelp: 'Aide', navPrivacy: 'Confidentialité', navContact: 'Contact', signIn: 'Se connecter', setupApp: 'Installer une appli', navPlayer: 'Ouvrir le lecteur',
  about: 'Sur invitation, tenu par quelqu’un de confiance plutôt que par une entreprise.',
  // home
  homeH: 'La musique qui reste à toi',
  homeP: 'Cloud Nine est une bibliothèque musicale privée, gérée par quelqu’un de confiance et partagée sur invitation. Écoute sur ton téléphone ou ton ordi, ou télécharge les titres pour les garder.',
  homeCta: 'Commencer',
  whyH: 'Ce qui change',
  free: 'Gratuit', freeD: 'Sans abonnement, sans carte. Ça tourne sur l’ordinateur de quelqu’un de confiance, pas chez une entreprise.',
  offline: 'Hors ligne', offlineD: 'Télécharge albums et playlists sur ton téléphone. Ils se lisent sans connexion.',
  noads: 'Sans pub', noadsD: 'Rien entre les titres, et personne ne revend ce que tu écoutes.',
  yours: 'La musique reste à toi.', yoursD: 'Ce sont des fichiers sur le serveur, pas une location : aucun store ni aucune entreprise ne peut te les retirer.',
  artists: 'Les artistes sont quand même payés.', artistsD: 'La page de chaque artiste mène à l’endroit où acheter sa musique.',
  joinH: 'Comment entrer', joinP: 'Pas de formulaire d’inscription : quelqu’un de confiance crée ton compte et t’invite.',
  j1: 'Ouvre ton invitation', j1b: 'Elle arrive par e-mail. Son bouton ouvre une page privée avec ton identifiant et ton mot de passe.',
  j2: 'Choisis où écouter', j2b: 'Installe l’appli que le guide propose pour ton téléphone, ou utilise le lecteur dans n’importe quel navigateur.',
  j3: 'Connecte-toi une fois', j3b: 'Entre l’identifiant et le mot de passe de ta page d’invitation. Tu restes connecté(e).',
  hostH: 'Héberge le tien', hostP: 'Cloud Nine est gratuit et open source. Installe-le sur un ordinateur que tu as déjà, ajoute ta musique et invite tes proches.', hostCta: 'Guide d’hébergement', j3cta: 'Guide pas à pas',
  // setup
  setupH: 'Commencer', setupP: 'Environ trois minutes. Choisis ton appareil, puis suis les étapes.', pc: 'Ordinateur',
  loginH: 'Tes identifiants', loginHint: 'Ouvre le lien de ton e-mail d’invitation pour voir ici ton identifiant et ton mot de passe.',
  server: 'Adresse du serveur', user: 'Identifiant', pass: 'Mot de passe', copy: 'Copier',
  i1: 'Installe Shelv Player', i1b: 'Elle est gratuite sur l’App Store. Cherche « Shelv ».',
  i2: 'Ajoute le serveur', i2b: 'Ouvre Shelv et ajoute un serveur. Colle l’adresse du serveur, puis ton identifiant et ton mot de passe.',
  i3: 'Télécharge pour garder', i3b: 'Touche la flèche de téléchargement sur un album ou une playlist. Ça se lit ensuite sans internet.',
  a1: 'Installe Ultrasonic', a1b: 'Elle est gratuite sur le Play Store et F-Droid. Cherche « Ultrasonic ».',
  a2: 'Ajoute le serveur', a2b: 'Ouvre Ultrasonic et ajoute un serveur. Colle l’adresse du serveur, puis ton identifiant et ton mot de passe.',
  a3: 'Télécharge pour garder', a3b: 'Appui long sur un album, puis Télécharger. Ça se lit ensuite sans internet.',
  c1: 'Ouvre le lecteur', c1b: 'Il marche dans n’importe quel navigateur. Connecte-toi avec ton identifiant et ton mot de passe.',
  c2: 'Tu préfères une appli ?', c2b: 'Feishin est gratuite sur Windows, macOS et Linux. Ajoute le serveur avec les trois mêmes infos.',
  // help
  helpH: 'Aide', helpP: 'Réponses rapides. Toujours bloqué(e) ? Contacte-nous plus bas.',
  q1: 'J’ai oublié mon mot de passe', q1a: 'Réponds à ton e-mail d’invitation. Tu recevras un nouveau lien personnel avec un nouveau mot de passe.',
  q2: 'L’appli n’arrive pas à se connecter', q2a: 'Vérifie que l’adresse du serveur commence par https:// et ne finit pas par un espace. Si ça ne marche toujours pas, le serveur est peut-être éteint un moment : réessaie plus tard.',
  q5: 'Je peux utiliser plusieurs appareils ?', q5a: 'Oui. Connecte-toi avec les mêmes identifiants partout. Tes playlists et favoris te suivent.',
  q6: 'Je peux partager mes identifiants ?', q6a: 'Évite. Demande à la personne qui t’a invité(e) d’envoyer une invitation à ton ami(e).',
  q7: 'Télécharger, ça consomme mon forfait ?', q7a: 'Oui, comme tout téléchargement. Télécharge en Wi-Fi, puis écoute hors ligne gratuitement.',
  contactH: 'Contact', contactP: 'Réponds à ton e-mail d’invitation : il arrive directement chez la personne qui gère ce Cloud Nine. Pas encore d’invitation ? Demande à la personne qui t’en a parlé.',
  // privacy
  privH: 'Confidentialité', privP: 'En bref : rien n’est vendu, rien ne te piste.',
  pv1: 'Ce site', pv1a: 'Il ne pose aucun cookie, n’affiche aucune pub et ne fait aucune statistique. Tous les fichiers viennent de ce serveur ; rien ne se charge depuis d’autres sites.',
  pv2: 'Ton lien d’invitation', pv2a: 'Tes identifiants voyagent après le # du lien. Les navigateurs n’envoient jamais cette partie à un serveur, et la page l’efface de la barre d’adresse dès qu’elle l’a lue.',
  pv3: 'Le serveur de musique', pv3a: 'Il garde ton compte, tes playlists, tes favoris et ce que tu as écouté, pour que tes applis puissent les afficher. Seule la personne qui gère ce Cloud Nine peut le voir. Ce n’est partagé avec personne.',
  pv4: 'Téléchargements', pv4a: 'Quand tu ajoutes une playlist dans le lecteur, le serveur récupère les titres lui-même. Les services utilisés voient le serveur, pas toi.',
  pv5: 'Sur ton appareil', pv5a: 'Ce site retient ta langue et le réglage du son, et vérifie si tu es déjà connecté(e) au lecteur ici, pour afficher le bon bouton. Tes identifiants restent dans l’onglet ouvert seulement, et sont oubliés quand tu le fermes.',
  // invitation
  tease: 'Une invitation t’attend', hint: 'Touche pour ouvrir',
  title: 'Tu as été choisi(e)', inviteP: 'Ta place est prête. Voici comment entrer.',
  inviteCta: 'Installer l’appli', inviteMore: 'C’est quoi, Cloud Nine ?', private: 'Garde cette page pour toi : elle montre ton mot de passe.',
  // set by JS
  copied: 'Copié', selected: 'Sélectionné', ready: 'Prêts à copier.', mute: 'Couper le son', unmute: 'Remettre le son', langSwitch: 'English', langShort: 'EN', langLabel: 'Read in English',
};
window.CN_EN = { copy: 'Copy', copied: 'Copied', selected: 'Selected', ready: 'Ready to copy.', mute: 'Mute sound', unmute: 'Turn sound on', langSwitch: 'Français', langShort: 'FR', langLabel: 'Lire en français', signIn: 'Sign in', homeCta: 'Get started', navPlayer: 'Open player', setupApp: 'Set up an app' };
