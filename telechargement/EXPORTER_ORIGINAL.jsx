// Eclat - exporte une copie de chaque document ouvert (sans modifier les originaux)
// dans %LOCALAPPDATA%\EclatRetouche\analyse pour comparaison.
#target photoshop
(function () {
    var out = new Folder(Folder.userData.parent.fsName + "\\Local\\EclatRetouche\\analyse");
    if (!out.exists) out.create();
    var old = app.activeDocument, n = 0, oldDlg = app.displayDialogs;
    app.displayDialogs = DialogModes.NO;
    try {
        for (var i = 0; i < app.documents.length; i++) {
            var d = app.documents[i];
            app.activeDocument = d;
            var dup = d.duplicate("eclat_export_" + i, false);
            // version « originale » : on masque les calques Eclat dans la COPIE uniquement
            var hid = 0;
            for (var j = 0; j < dup.layers.length; j++) {
                if (dup.layers[j].name.indexOf("clat") >= 0 && dup.layers[j].name.indexOf("\u00b7") >= 0) { dup.layers[j].visible = false; hid++; }
            }
            if (hid == 0) { dup.close(SaveOptions.DONOTSAVECHANGES); continue; }
            try { dup.flatten(); } catch (e1) {}
            if (dup.bitsPerChannel != BitsPerChannelType.EIGHT) dup.bitsPerChannel = BitsPerChannelType.EIGHT;
            var o = new JPEGSaveOptions(); o.quality = 12; o.embedColorProfile = true;
            var name = d.name.replace(/[^A-Za-z0-9_\-]/g, "_");
            dup.saveAs(new File(out.fsName + "\\" + name + "_original.jpg"), o, true, Extension.LOWERCASE);
            dup.close(SaveOptions.DONOTSAVECHANGES);
            n++;
        }
    } finally {
        app.displayDialogs = oldDlg;
        app.activeDocument = old;
    }
    alert(n + " original(aux) exporte(s) pour analyse.");
})();
