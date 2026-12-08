// Diizzy Edit - mise a jour du panneau (a lancer depuis Photoshop :
// Fichier > Scripts > Parcourir...). Fonctionne sur Windows et sur Mac.
#target photoshop
(function () {
    try {
        var isMac = ($.os.toLowerCase().indexOf("mac") === 0);
        // Windows : Folder.userData = ...\AppData\Roaming ; Mac : ~/Library/Application Support
        var local = isMac ? Folder.userData.fsName + "/EclatRetouche/cep"
                          : Folder.userData.parent.fsName + "/Local/EclatRetouche/cep";
        var src = new Folder(local);
        var dst = new Folder(Folder.userData.fsName + "/Adobe/CEP/extensions/com.eclat.retouche");
        if (!src.exists) { alert("Dossier introuvable : " + local); return; }
        function cp(s, d) {
            if (!d.exists) d.create();
            var fs = s.getFiles();
            for (var i = 0; i < fs.length; i++) {
                var f = fs[i];
                if (f instanceof Folder) cp(f, new Folder(d.fsName + "/" + f.name));
                else f.copy(d.fsName + "/" + f.name);
            }
        }
        cp(src, dst);
        alert("Panneau Diizzy Edit mis a jour.\nFermez puis rouvrez Photoshop.");
    } catch (e) { alert("Erreur : " + e.message); }
})();
