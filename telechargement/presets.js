/* Définition des 7 modules (curseurs) et des préréglages « 1 clic ». */
/* t: 'r' curseur, 's' liste, 'c' couleur, 'f' fichier ; b: 'bêta' */
var MODULE_DEFS = [
  { id: 'peau', label: 'Peau', layer: 'Peau', controls: [
    { k: 'imperfections', l: 'Boutons & imperfections' },
    { k: 'garder_grains_beaute', l: 'Garder les grains de beauté', t: 'b', d: true },
    { k: 'lissage', l: 'Lissage intelligent' },
    { k: 'taches', l: 'Taches pigmentaires' },
    { k: 'acne', l: 'Acné en relief (boutons serrés, peau granuleuse)' },
    { k: 'marques', l: 'Marques d\'acné & taches diffuses' },
    { k: 'cicatrices', l: 'Cicatrices' },
    { k: 'pores', l: 'Réduction des pores' },
    { k: 'teint', l: 'Uniformiser le teint' },
    { k: 'cernes', l: 'Cernes' },
    { k: 'rides', l: 'Rides & ridules', b: 1 },
    { k: 'brillance', l: 'Brillances' },
    { k: 'texture', l: 'Préserver la texture', d: 60 },
    { k: 'finition', l: 'Finition de la peau', t: 's', opts: [['', 'Naturelle (aucune)'], ['mat', 'Mat'], ['satin', 'Satin'], ['eclatant', 'Éclatant']] },
    { k: 'corps_force', l: 'Force sur la peau du corps', d: 100 },
    { h: 'Séparation des fréquences — visage' },
    { k: 'fs_visage', l: 'Force (0 = désactivée)' },
    { k: 'fs_visage_hf', l: 'Haute fréquence (texture : − doux / + net)', min: -100, d: 10 },
    { k: 'fs_visage_bf', l: 'Basse fréquence (teint unifié)', d: 50 },
    { h: 'Séparation des fréquences — peau du corps' },
    { k: 'fs_corps', l: 'Force (0 = désactivée)' },
    { k: 'fs_corps_hf', l: 'Haute fréquence (texture : − doux / + net)', min: -100, d: 10 },
    { k: 'fs_corps_bf', l: 'Basse fréquence (teint unifié)', d: 50 },
    { h: 'Grain de peau' },
    { k: 'grain_regenere', l: 'Grain régénéré (texture fine et régulière)' },
    { h: 'Sculpter le visage (volumes)' },
    { k: 'sculpter', l: 'Sculpter' },
    { k: 'sculpt_traits', l: 'Traits (nez, yeux, bouche, pommettes)', d: 80 },
    { k: 'sculpt_contours', l: 'Contours (tempes, joues, mâchoire)', d: 80 }
  ]},
  { id: 'dodgeburn', label: 'Dodge & Burn', layer: 'Dodge & Burn', controls: [
    { h: 'Automatique' },
    { n: 'Comme en retouche beauté : la peau est unifiée sans perdre son grain (micro), puis le visage est modelé — lumières sur le nez, le front, les pommettes et sous les yeux, ombres aux tempes, sous les pommettes et sur la mâchoire.' },
    { k: 'micro', l: 'Micro D&B — unifier les petites ombres et taches' },
    { k: 'lumieres', l: 'Lumières (nez, front, pommettes, sous les yeux)' },
    { k: 'ombres', l: 'Ombres (tempes, creux des joues, mâchoire)' },
    { k: 'eclat', l: 'Éclat glossy (peau lumineuse sur les points hauts)' },
    { k: 'suivre_lumiere', l: 'Suivre la lumière de la photo', d: 70 },
    { k: 'corps', l: 'Micro D&B aussi sur la peau du corps' },
    { k: 'corps_volume', l: 'Modelé du corps (épaules, poitrine, ventre, bras)' },
    { h: 'Manuel (au pinceau)' },
    { n: 'Crée un groupe « Dodge & Burn » : un calque Dodge et un calque Burn (gris neutre, Lumière tamisée) et une aide visuelle noir & blanc (masquée). Peignez en blanc sur Dodge, en noir sur Burn, pinceau doux à 3–8 % d\'opacité.' },
    { t: 'a', l: 'Créer les calques Dodge & Burn', act: 'eclatDodgeBurnLayers',
      ok: 'Calques Dodge & Burn créés. Pinceau doux, opacité 3–8 % : blanc sur Dodge, noir sur Burn (touche X pour inverser).' }
  ]},
  { id: 'visage', label: 'Visage', layer: 'Visage', controls: [
    { k: 'yeux_eclat', l: 'Blanchir les yeux' },
    { k: 'yeux_nettete', l: 'Netteté des yeux' },
    { k: 'dents', l: 'Blanchiment des dents' },
    { k: 'yeux_rouges', l: 'Yeux rouges' },
    { k: 'veines_yeux', l: 'Veines rouges du blanc de l\'œil' },
    { k: 'reflet_iris', l: 'Petit reflet de lumière dans l\'iris' },
    { k: 'sourcils', l: 'Sourcils' },
    { k: 'levres', l: 'Lèvres' },
    { k: 'poches', l: 'Poches sous les yeux' },
    { k: 'harmonisation', l: 'Harmoniser l\'éclairage du visage' },
    { k: 'symetrie', l: 'Symétrie du visage', b: 1 }
  ]},
  { id: 'lunettes', label: 'Lunettes', layer: 'Lunettes', controls: [
    { h: 'Reflets sur les verres' },
    { n: 'Automatique : le contour des verres est trouvé tout seul. Pour un retrait maximal, détourez les verres au Lasso (Maj pour ajouter le 2e verre) avant « Appliquer » : tout reflet dans la sélection est enlevé.' },
    { k: 'reflets', l: 'Enlever les reflets', d: 90 },
    { k: 'raccord', l: 'Raccord avec la peau autour des lunettes', d: 70 },
    { k: 'reflets_oeil', l: 'Reflets devant l\'œil', d: 40 },
    { k: 'points_brules', l: 'Reconstruire les points de reflet blancs', t: 'b', d: true }
  ]},
  { id: 'vetements', label: 'Vêtements', layer: 'Vêtements', controls: [
    { h: 'Repassage' },
    { k: 'plis', l: 'Repasser le tissu' },
    { k: 'plis_fins', l: 'Froissures légères', d: 100 },
    { k: 'plis_profonds', l: 'Grands plis (taille, coudes, aisselles)', d: 100 },
    { h: 'Propreté' },
    { k: 'poussieres', l: 'Poussières & peluches' },
    { k: 'taches', l: 'Taches' },
    { k: 'bords', l: 'Silhouette nette (contour contre le fond)' },
    { k: 'protection_objets', l: 'Ne pas toucher aux boutons, bijoux et montre', t: 'b', d: true },
    { h: 'Couleur & matière' },
    { k: 'correction_couleur', l: 'Corriger les couleurs' },
    { k: 'texture', l: 'Texture du tissu' },
    { k: 'luminosite', l: 'Luminosité', min: -100 },
    { h: 'Changer la couleur' },
    { n: 'La nouvelle couleur est posée sur un calque à part, avec un masque : peignez en blanc sur le masque pour ajouter une partie oubliée, en noir pour en retirer. Astuce : entourez au Lasso les parties à ajouter AVANT « Appliquer ».' },
    { k: 'teinte', l: 'Teinte (°)', min: -180, max: 180 },
    { k: 'saturation', l: 'Saturation', min: -100 },
    { k: 'couleur_cible', l: 'ou couleur exacte', t: 'c' }
  ]},
  { id: 'cheveux', label: 'Cheveux', layer: 'Cheveux', controls: [
    { k: 'definition', l: 'Définition des boucles' },
    { k: 'rebelles', l: 'Cheveux rebelles', b: 1 },
    { k: 'nettete', l: 'Netteté' },
    { k: 'volume', l: 'Effet volume' },
    { k: 'reflets', l: 'Reflets indésirables' },
    { h: 'Changer la couleur' },
    { n: 'La nouvelle couleur est posée sur un calque à part, avec un masque : peignez en blanc sur le masque pour ajouter une partie oubliée, en noir pour en retirer. Astuce : entourez au Lasso les parties à ajouter AVANT « Appliquer ».' },
    { k: 'teinte', l: 'Teinte (°)', min: -180, max: 180 },
    { k: 'saturation', l: 'Saturation', min: -100 },
    { k: 'couleur_cible', l: 'ou couleur exacte', t: 'c' }
  ]},
  { id: 'fond', label: 'Arrière-plan', layer: 'Arrière-plan', controls: [
    { k: 'mode', l: 'Action', t: 's', opts: [
      ['aucun', 'Aucune (nettoyage seul)'], ['transparent', 'Supprimer le fond (détourage)'],
      ['couleur', 'Remplacer par une couleur'], ['studio', 'Fond studio'],
      ['flou', 'Flouter le fond'], ['recolorer', 'Changer la couleur du fond']] },
    { k: 'couleur', l: 'Couleur du fond', t: 'c', d: '#6b6f78' },
    { k: 'flou', l: 'Intensité du flou', d: 50 },
    { k: 'flou_type', l: 'Type de flou', t: 's', opts: [['uniforme', 'Uniforme (doux)'], ['objectif', 'Objectif (bokeh)'], ['mouvement', 'Mouvement (filé)'], ['zoom', 'Zoom (radial)']] },
    { k: 'eclairage', l: 'Éclairage studio', d: 60 },
    { k: 'contours', l: 'Finesse des contours (cheveux)', d: 50 },
    { k: 'nettoyage', l: 'Nettoyer / uniformiser le fond' },
    { k: 'unifier_eclairage', l: 'Unifier l\'éclairage du fond (coins, taches de lumière)' },
    { k: 'anti_posterisation', l: 'Dégradés lisses (anti-postérisation)', t: 'b', d: false },
    { h: 'Couleur de fond visée (même rendu sur toute une série)' },
    { k: 'fond_cible', l: 'Couleur visée', t: 'c' },
    { k: 'fond_cible_force', l: 'Force', d: 100 },
    { h: 'Ajuster le fond existant' },
    { k: 'fond_luminosite', l: 'Luminosité du fond', min: -100 },
    { k: 'fond_saturation', l: 'Saturation du fond', min: -100 },
    { k: 'fond_teinte', l: 'Teinte du fond (°)', min: -180, max: 180 }
  ], extra: 'fond' },
  { id: 'couleur', label: 'Couleurs', layer: 'Colorimétrie', controls: [
    { k: 'balance_auto', l: 'Balance des blancs auto' },
    { k: 'temperature', l: 'Température', min: -100 },
    { k: 'teinte', l: 'Teinte (vert ↔ magenta)', min: -100 },
    { k: 'lumiere_peau', l: 'Lumière de la peau', min: -100 },
    { k: 'eclat_peau', l: 'Éclat chaud de la peau' },
    { k: 'exposition_auto', l: 'Exposition auto' },
    { k: 'peau_cible', l: 'Luminosité visée de la peau (0 = auto)' },
    { k: 'exposition', l: 'Exposition', min: -100 },
    { k: 'contraste_intelligent', l: 'Contraste intelligent' },
    { k: 'hautes_lumieres', l: 'Hautes lumières', min: -100 },
    { k: 'ombres', l: 'Ombres', min: -100 },
    { k: 'noirs', l: 'Noirs (− déboucher / + accentuer)', min: -100 },
    { k: 'tons_peau', l: 'Harmoniser les tons chair' },
    { k: 'clarte', l: 'Clarté (relief)' },
    { k: 'vibrance', l: 'Vibrance', min: -100 },
    { k: 'saturation', l: 'Saturation', min: -100 },
    { h: 'Étalonnage' },
    { k: 'etalonnage', l: 'Style', t: 's', opts: [['', 'Aucun'], ['cinema', 'Cinéma (teal & orange)'],
      ['chaud', 'Chaud doré'], ['froid', 'Froid nordique'], ['film_mat', 'Film mat'], ['pastel', 'Pastel'], ['nb', 'Noir & blanc']] },
    { k: 'etalonnage_intensite', l: 'Intensité du style', d: 70 },
    { h: 'HSL / couleurs sélectives' },
    { k: 'hsl_couleur', l: 'Couleur', t: 's', opts: [['rouge', 'Rouges'], ['orange', 'Oranges'], ['jaune', 'Jaunes'],
      ['vert', 'Verts'], ['aqua', 'Aquas'], ['bleu', 'Bleus'], ['violet', 'Violets'], ['magenta', 'Magentas']] },
    { k: 'hsl_teinte', l: 'Teinte', min: -100 },
    { k: 'hsl_saturation', l: 'Saturation', min: -100 },
    { k: 'hsl_luminance', l: 'Luminance', min: -100 },
    { h: 'Correspondance & LUT' },
    { k: 'reference', l: 'Photo de référence', t: 'f', kind: 'image' },
    { k: 'correspondance', l: 'Force de la correspondance', d: 80 },
    { k: 'lut_texte', l: 'Fichier LUT (.cube)', t: 'f', kind: 'cube' },
    { k: 'lut_intensite', l: 'Intensité de la LUT', d: 100 }
  ]},
  { id: 'exterieur', label: 'Hors studio', layer: 'Hors studio', controls: [
    { h: 'Sujet' },
    { k: 'deboucher_sujet', l: 'Déboucher le sujet (ombres, contre-jour)' },
    { k: 'expo_sujet', l: 'Exposition du sujet', min: -100 },
    { k: 'lumiere_visage', l: 'Lumière douce sur le visage (réflecteur)' },
    { k: 'dominante_peau', l: 'Neutraliser les reflets sur la peau (vert, orange, bleu)' },
    { k: 'temperature_sujet', l: 'Température du sujet', min: -100 },
    { h: 'Décor' },
    { k: 'expo_decor', l: 'Exposition du décor', min: -100 },
    { k: 'saturation_decor', l: 'Saturation du décor', min: -100 },
    { k: 'temperature_decor', l: 'Température du décor (lumière mixte)', min: -100 },
    { k: 'ciel', l: 'Ciel : récupérer et bleuir' },
    { k: 'verdure_teinte', l: 'Végétation : teinte (− sèche / + émeraude)', min: -100 },
    { k: 'verdure_saturation', l: 'Végétation : saturation', min: -100 },
    { k: 'brume', l: 'Brume / voile (− ajouter / + enlever)', min: -100 },
    { h: 'Ambiance' },
    { k: 'lumiere_doree', l: 'Lumière dorée (fin de journée)' },
    { k: 'direction_lumiere', l: 'Direction de la lumière dorée', t: 's', opts: [['gauche', 'Depuis la gauche'], ['droite', 'Depuis la droite'], ['haut', 'Depuis le haut']] },
    { k: 'vignettage', l: 'Vignettage (− enlever / + ajouter)', min: -100 },
    { k: 'bruit_iso', l: 'Réduction du bruit (haute sensibilité)' }
  ]},
  { id: 'rendu', label: 'Rendu pro', layer: 'Rendu', controls: [
    { h: 'Fond & ambiance' },
    { k: 'fond_sombre', l: 'Fond (− plus clair / + low-key sombre)', min: -100 },
    { k: 'vignettage_sujet', l: 'Vignettage autour du sujet' },
    { k: 'noirs_profonds', l: 'Noirs profonds' },
    { h: 'Sujet' },
    { k: 'detacher_sujet', l: 'Détacher le sujet du fond' },
    { k: 'clarte_sujet', l: 'Clarté / micro-contraste du sujet', min: -100 },
    { k: 'traits_hd', l: 'Traits HD (yeux, cils, sourcils, lèvres, barbe)' },
    { h: 'Peau' },
    { k: 'peau_riche', l: 'Peau chaude et riche' },
    { k: 'glow_peau', l: 'Glow (peau lumineuse et satinée)' },
    { h: 'Virage couleur' },
    { k: 'ombres_froides', l: 'Ombres froides', min: -100 },
    { k: 'lumieres_chaudes', l: 'Lumières chaudes', min: -100 }
  ]},
  { id: 'details', label: 'Mains & détails', layer: 'Mains & détails', controls: [
    { k: 'imperfections', l: 'Imperfections des mains' },
    { k: 'veines', l: 'Atténuer les veines' },
    { k: 'ongles', l: 'Ongles & cuticules', b: 1 },
    { k: 'cicatrices', l: 'Petites cicatrices' },
    { k: 'nettete', l: 'Netteté des détails' },
    { k: 'bruit', l: 'Réduction du bruit' }
  ]}
];

var PRESETS = {
  "Départ neutre (je règle moi-même)": {
    "peau": {
      "imperfections": 60,
      "texture": 70
    }
  },
  "Studio Glow (mon style)": {
    "peau": {
      "imperfections": 85,
      "taches": 50,
      "lissage": 20,
      "pores": 0,
      "teint": 45,
      "cernes": 40,
      "brillance": 20,
      "texture": 80,
      "rides": 0
    },
    "visage": {
      "yeux_eclat": 60,
      "yeux_nettete": 50,
      "dents": 80,
      "levres": 40,
      "sourcils": 20,
      "harmonisation": 30
    },
    "details": {
      "imperfections": 50,
      "nettete": 50,
      "bruit": 15
    },
    "cheveux": {
      "nettete": 50,
      "definition": 55
    },
    "vetements": {
      "luminosite": 40,
      "saturation": 20
    },
    "couleur": {
      "ombres": 20,
      "lumiere_peau": 50,
      "eclat_peau": 40,
      "vibrance": 30,
      "clarte": 30,
      "contraste_intelligent": 20,
      "exposition_auto": 100,
      "peau_cible": 24
    },
    "fond": {
      "mode": "aucun",
      "nettoyage": 60,
      "fond_cible": "#6861b9",
      "fond_cible_force": 100
    }
  },
  "Naturel": {
    "peau": {
      "imperfections": 75,
      "taches": 35,
      "lissage": 15,
      "teint": 35,
      "cernes": 30,
      "brillance": 30,
      "texture": 75
    },
    "visage": {
      "yeux_eclat": 35,
      "yeux_nettete": 25,
      "dents": 45
    },
    "details": {
      "imperfections": 40,
      "bruit": 15
    },
    "couleur": {
      "contraste_intelligent": 20
    }
  },
  "Beauté / Glamour": {
    "peau": {
      "imperfections": 90,
      "taches": 60,
      "cicatrices": 40,
      "lissage": 35,
      "pores": 20,
      "teint": 55,
      "cernes": 55,
      "rides": 25,
      "brillance": 55,
      "texture": 65
    },
    "visage": {
      "yeux_eclat": 55,
      "yeux_nettete": 40,
      "dents": 65,
      "sourcils": 25,
      "levres": 30,
      "poches": 35,
      "harmonisation": 25
    },
    "details": {
      "imperfections": 60,
      "veines": 35,
      "nettete": 20,
      "bruit": 25
    },
    "couleur": {
      "contraste_intelligent": 30,
      "ombres": 15,
      "eclat_peau": 25
    }
  },
  "Mariage": {
    "peau": {
      "imperfections": 80,
      "taches": 40,
      "lissage": 25,
      "pores": 10,
      "teint": 45,
      "cernes": 45,
      "rides": 15,
      "brillance": 50,
      "texture": 70
    },
    "visage": {
      "yeux_eclat": 40,
      "yeux_nettete": 30,
      "dents": 55,
      "poches": 25
    },
    "details": {
      "imperfections": 50,
      "veines": 25,
      "bruit": 25
    },
    "couleur": {
      "contraste_intelligent": 20,
      "ombres": 20,
      "hautes_lumieres": -20,
      "etalonnage": "chaud",
      "etalonnage_intensite": 30
    }
  },
  "Corporate / LinkedIn": {
    "peau": {
      "imperfections": 75,
      "taches": 30,
      "lissage": 15,
      "teint": 40,
      "cernes": 45,
      "brillance": 40,
      "texture": 75
    },
    "visage": {
      "yeux_eclat": 35,
      "yeux_nettete": 30,
      "dents": 45,
      "poches": 25,
      "harmonisation": 20
    },
    "details": {
      "bruit": 25,
      "nettete": 20
    },
    "couleur": {
      "contraste_intelligent": 25
    }
  },
  "Homme": {
    "peau": {
      "imperfections": 70,
      "taches": 25,
      "lissage": 10,
      "teint": 30,
      "cernes": 35,
      "brillance": 60,
      "texture": 85
    },
    "visage": {
      "yeux_eclat": 25,
      "yeux_nettete": 35,
      "dents": 35
    },
    "details": {
      "bruit": 20,
      "nettete": 30
    },
    "couleur": {
      "contraste_intelligent": 30
    }
  },
  "Femme": {
    "peau": {
      "imperfections": 85,
      "taches": 50,
      "lissage": 25,
      "pores": 10,
      "teint": 50,
      "cernes": 50,
      "rides": 15,
      "brillance": 45,
      "texture": 70,
      "fs_visage": 30,
      "fs_visage_hf": 10,
      "fs_visage_bf": 50,
      "fs_corps": 20,
      "fs_corps_hf": 10,
      "fs_corps_bf": 40
    },
    "visage": {
      "yeux_eclat": 50,
      "yeux_nettete": 35,
      "dents": 55,
      "levres": 30,
      "sourcils": 20,
      "poches": 30,
      "harmonisation": 20
    },
    "details": {
      "imperfections": 50,
      "veines": 25,
      "bruit": 20
    },
    "cheveux": {
      "rebelles": 30,
      "reflets": 20
    },
    "couleur": {
      "contraste_intelligent": 20,
      "lumiere_peau": 20,
      "eclat_peau": 25
    }
  },
  "Photo de groupe": {
    "peau": {
      "imperfections": 70,
      "taches": 30,
      "lissage": 10,
      "teint": 35,
      "cernes": 35,
      "brillance": 45,
      "texture": 80,
      "corps_force": 70
    },
    "visage": {
      "yeux_eclat": 35,
      "yeux_nettete": 30,
      "dents": 45
    },
    "details": {
      "imperfections": 30,
      "bruit": 25,
      "nettete": 20
    },
    "vetements": {
      "plis": 45,
      "poussieres": 30
    },
    "couleur": {
      "contraste_intelligent": 25,
      "exposition_auto": 70
    }
  },
  "Extérieur · plein soleil": {
    "peau": {
      "imperfections": 75,
      "taches": 35,
      "lissage": 10,
      "teint": 35,
      "cernes": 35,
      "brillance": 45,
      "texture": 80
    },
    "exterieur": {
      "deboucher_sujet": 45,
      "dominante_peau": 40,
      "ciel": 40,
      "brume": 20
    },
    "couleur": {
      "hautes_lumieres": -30,
      "contraste_intelligent": 15
    }
  },
  "Extérieur · ombre / nuageux": {
    "peau": {
      "imperfections": 75,
      "taches": 35,
      "lissage": 10,
      "teint": 35,
      "cernes": 35,
      "brillance": 45,
      "texture": 80
    },
    "exterieur": {
      "lumiere_visage": 30,
      "dominante_peau": 50,
      "temperature_sujet": 20,
      "temperature_decor": 10,
      "brume": 25
    },
    "couleur": {
      "vibrance": 20,
      "contraste_intelligent": 25
    }
  },
  "Extérieur · heure dorée": {
    "peau": {
      "imperfections": 75,
      "taches": 35,
      "lissage": 10,
      "teint": 35,
      "cernes": 35,
      "brillance": 45,
      "texture": 80
    },
    "exterieur": {
      "lumiere_doree": 45,
      "direction_lumiere": "gauche",
      "deboucher_sujet": 25,
      "vignettage": 20
    },
    "couleur": {
      "hautes_lumieres": -20,
      "contraste_intelligent": 15
    }
  },
  "Extérieur · soirée / nuit (flash)": {
    "peau": {
      "imperfections": 75,
      "taches": 35,
      "lissage": 10,
      "teint": 35,
      "cernes": 35,
      "brillance": 45,
      "texture": 80
    },
    "exterieur": {
      "deboucher_sujet": 30,
      "lumiere_visage": 20,
      "dominante_peau": 40,
      "temperature_decor": 20,
      "expo_decor": -10,
      "vignettage": 25,
      "bruit_iso": 50
    },
    "couleur": {
      "contraste_intelligent": 20
    }
  },
  "Urbain / rue": {
    "peau": {
      "imperfections": 75,
      "taches": 35,
      "lissage": 10,
      "teint": 35,
      "cernes": 35,
      "brillance": 45,
      "texture": 80
    },
    "exterieur": {
      "deboucher_sujet": 30,
      "saturation_decor": -20,
      "brume": 30,
      "vignettage": 25
    },
    "couleur": {
      "clarte": 25,
      "contraste_intelligent": 30
    }
  },
  "Rendu · Low-key élégant": {
    "peau": {
      "imperfections": 85,
      "taches": 45,
      "teint": 45,
      "cernes": 40,
      "texture": 75,
      "fs_visage": 35,
      "fs_visage_bf": 55,
      "sculpter": 55
    },
    "rendu": {
      "fond_sombre": 70,
      "vignettage_sujet": 45,
      "noirs_profonds": 50,
      "detacher_sujet": 45,
      "clarte_sujet": 30,
      "traits_hd": 55,
      "peau_riche": 40,
      "glow_peau": 35,
      "ombres_froides": 30,
      "lumieres_chaudes": 25
    }
  },
  "Rendu · Corporate HD": {
    "peau": {
      "imperfections": 85,
      "taches": 45,
      "teint": 45,
      "cernes": 40,
      "texture": 75,
      "fs_visage": 35,
      "fs_visage_bf": 55,
      "sculpter": 55
    },
    "vetements": {
      "plis": 45
    },
    "lunettes": {
      "reflets": 70
    },
    "rendu": {
      "fond_sombre": 25,
      "vignettage_sujet": 40,
      "noirs_profonds": 35,
      "detacher_sujet": 35,
      "clarte_sujet": 45,
      "traits_hd": 70,
      "peau_riche": 35,
      "glow_peau": 20,
      "lumieres_chaudes": 15
    }
  },
  "Rendu · Glow éditorial": {
    "peau": {
      "imperfections": 85,
      "taches": 45,
      "teint": 45,
      "cernes": 40,
      "texture": 75,
      "fs_visage": 35,
      "fs_visage_bf": 55,
      "sculpter": 55
    },
    "rendu": {
      "vignettage_sujet": 25,
      "noirs_profonds": 30,
      "detacher_sujet": 30,
      "clarte_sujet": 15,
      "traits_hd": 50,
      "peau_riche": 55,
      "glow_peau": 60,
      "ombres_froides": 15,
      "lumieres_chaudes": 35
    }
  },
  "Peau lisse & texturée (retoucheur)": {
    "dodgeburn": { "micro": 50, "lumieres": 30, "ombres": 25, "suivre_lumiere": 70 },
    "peau": { "acne": 45, "marques": 55,
      "imperfections": 80,
      "taches": 45,
      "garder_grains_beaute": true,
      "texture": 75,
      "fs_visage": 60,
      "fs_visage_hf": 35,
      "fs_visage_bf": 65,
      "fs_corps": 45,
      "fs_corps_hf": 25,
      "fs_corps_bf": 55,
      "grain_regenere": 45,
      "sculpter": 35
    }
  },
  "Glamour studio (porcelaine & sculpté)": {
    "dodgeburn": { "micro": 80, "lumieres": 85, "ombres": 75, "suivre_lumiere": 55, "corps": 60, "corps_volume": 70 },
    "peau": { "imperfections": 85, "acne": 60, "marques": 70, "taches": 60, "garder_grains_beaute": true, "teint": 40, "texture": 70,
              "fs_visage": 95, "fs_visage_hf": 10, "fs_visage_bf": 85, "fs_corps": 90, "fs_corps_hf": 0, "fs_corps_bf": 80,
              "grain_regenere": 70 },
    "visage": { "yeux_eclat": 40, "yeux_nettete": 45, "veines_yeux": 55 },
    "rendu": { "glow_peau": 45, "traits_hd": 50, "peau_riche": 35 }
  },
  "Beauté sculptée (dodge & burn pro)": {
    "dodgeburn": { "micro": 70, "lumieres": 60, "ombres": 50, "suivre_lumiere": 65 },
    "peau": { "acne": 55, "marques": 65, "imperfections": 80, "taches": 55, "garder_grains_beaute": true, "teint": 30, "texture": 75,
              "fs_visage": 80, "fs_visage_hf": 15, "fs_visage_bf": 75, "fs_corps": 70, "fs_corps_hf": 5, "fs_corps_bf": 65,
              "grain_regenere": 40 },
    "visage": { "yeux_eclat": 35, "yeux_nettete": 40, "veines_yeux": 50 },
    "rendu": { "glow_peau": 30, "traits_hd": 45, "peau_riche": 30 }
  },
  "Beauté haut de gamme (peau unie, grain fin)": {
    "dodgeburn": { "micro": 65, "lumieres": 45, "ombres": 35, "suivre_lumiere": 70 },
    "peau": { "acne": 50, "marques": 60,
      "imperfections": 85,
      "taches": 60,
      "garder_grains_beaute": true,
      "teint": 35,
      "texture": 70,
      "fs_visage": 85,
      "fs_visage_hf": 0,
      "fs_visage_bf": 80,
      "fs_corps": 75,
      "fs_corps_hf": 0,
      "fs_corps_bf": 70,
      "grain_regenere": 75,
      "sculpter": 45
    },
    "visage": {
      "yeux_eclat": 40,
      "yeux_nettete": 35,
      "veines_yeux": 60
    },
    "rendu": {
      "glow_peau": 35,
      "traits_hd": 50,
      "peau_riche": 25
    }
  },
  "Mélanine riche (peau dense & brillante)": {
    "peau": {
      "imperfections": 85,
      "acne": 60,
      "marques": 65,
      "taches": 50,
      "garder_grains_beaute": true,
      "teint": 35,
      "texture": 80,
      "fs_visage": 75,
      "fs_visage_hf": 10,
      "fs_visage_bf": 70,
      "fs_corps": 65,
      "fs_corps_hf": 5,
      "fs_corps_bf": 60,
      "grain_regenere": 35,
      "sculpter": 35,
      "sculpt_traits": 70,
      "sculpt_contours": 70
    },
    "dodgeburn": {
      "micro": 70,
      "lumieres": 70,
      "ombres": 60,
      "eclat": 70,
      "suivre_lumiere": 70
    },
    "visage": {
      "yeux_eclat": 40,
      "yeux_nettete": 45,
      "veines_yeux": 60
    },
    "couleur": {
      "lumiere_peau": 25,
      "eclat_peau": 20
    },
    "rendu": {
      "peau_riche": 60,
      "glow_peau": 45,
      "traits_hd": 55,
      "noirs_profonds": 10,
      "clarte_sujet": 20
    }
  },
  "Beauté glossy (éclat & volumes marqués)": {
    "peau": {
      "imperfections": 90,
      "acne": 65,
      "marques": 70,
      "taches": 55,
      "garder_grains_beaute": true,
      "teint": 45,
      "cernes": 35,
      "texture": 70,
      "fs_visage": 85,
      "fs_visage_hf": 15,
      "fs_visage_bf": 80,
      "fs_corps": 75,
      "fs_corps_hf": 5,
      "fs_corps_bf": 70,
      "grain_regenere": 45,
      "sculpter": 45,
      "sculpt_traits": 75,
      "sculpt_contours": 75
    },
    "dodgeburn": {
      "micro": 75,
      "lumieres": 75,
      "ombres": 65,
      "eclat": 90,
      "suivre_lumiere": 75,
      "corps": true
    },
    "visage": {
      "yeux_eclat": 45,
      "yeux_nettete": 50,
      "veines_yeux": 60,
      "levres": 30
    },
    "couleur": {
      "lumiere_peau": 20,
      "eclat_peau": 25
    },
    "rendu": {
      "peau_riche": 40,
      "glow_peau": 60,
      "traits_hd": 55,
      "noirs_profonds": 20,
      "lumieres_chaudes": 20
    }
  }
};
