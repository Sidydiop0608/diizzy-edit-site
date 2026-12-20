// Diizzy Edit - partie ExtendScript (Windows et Mac, Photoshop 2022 et plus) (s'execute dans Photoshop).
// Fichier volontairement sans accents (compatibilite ExtendScript).

function _err(e) {
    var m = String(e && e.message ? e.message : e);
    if (/8800|g[e\u00e9]n[e\u00e9]rale|general Photoshop/i.test(m)) m = "Photoshop a refuse l'operation (" + m.replace(/[\r\n]+/g, " ") + "). Cliquez une fois sur la photo puis relancez.";
    return "ERR|" + m;
}
function _c(s) { return charIDToTypeID(s); }
function _s(s) { return stringIDToTypeID(s); }

function _hasSelection(doc) {
    try { var b = doc.selection.bounds; return !!b; } catch (e) { return false; }
}

// Copie le calque actif de src vers doc, tout en haut. Trois methodes, dans l'ordre :
// ActionManager (fiable sur Mac / Rosetta), DOM, puis copier-coller. Renvoie le nouveau calque.
function _transfer(src, doc, lay) {
    var errs = [];
    var before = _allLayers(doc.layers, []).length;
    // a) ActionManager : Dupliquer le calque vers le document (par son identifiant)
    try {
        app.activeDocument = src; src.activeLayer = lay;
        var d = new ActionDescriptor(), r = new ActionReference();
        r.putEnumerated(_c("Lyr "), _c("Ordn"), _c("Trgt"));
        d.putReference(_c("null"), r);
        var r2 = new ActionReference();
        try { r2.putIdentifier(_c("Dcmn"), doc.id); } catch (ei) { r2.putName(_c("Dcmn"), doc.name); }
        d.putReference(_c("T   "), r2);
        executeAction(_c("Dplc"), d, DialogModes.NO);
        app.activeDocument = doc;
        if (_allLayers(doc.layers, []).length > before) return _toTop(doc, doc.activeLayer);
    } catch (e1) { errs.push("AM: " + (e1.message || e1)); }
    // b) DOM
    try {
        app.activeDocument = src;
        lay.duplicate(doc, ElementPlacement.PLACEATBEGINNING);
        app.activeDocument = doc;
        if (_allLayers(doc.layers, []).length > before) return doc.layers[0];
    } catch (e2) { errs.push("DOM: " + (e2.message || e2)); }
    // c) copier-coller (meme taille : le collage tombe exactement en place)
    try {
        app.activeDocument = src;
        src.selection.selectAll(); src.selection.copy(); src.selection.deselect();
        app.activeDocument = doc;
        try { doc.activeLayer = doc.layers[0]; } catch (ea) {}
        doc.paste();
        var nl = doc.activeLayer;
        var b = nl.bounds;
        if (b[0].as("px") != 0 || b[1].as("px") != 0) nl.translate(-b[0].as("px"), -b[1].as("px"));
        return _toTop(doc, nl);
    } catch (e3) { errs.push("copier-coller: " + (e3.message || e3)); }
    throw new Error("Pose du calque impossible (" + errs.join(" / ") + ")");
}
function _toTop(doc, l) {
    try { if (doc.layers[0] != l) l.move(doc.layers[0], ElementPlacement.PLACEBEFORE); } catch (e) {}
    try { doc.activeLayer = l; } catch (e2) {}
    return l;
}

var _eclatOldDialogs = null;
function _quiet() { if (_eclatOldDialogs === null) _eclatOldDialogs = app.displayDialogs; app.displayDialogs = DialogModes.NO; }
// Rend a Photoshop son comportement normal (boites de dialogue) quoi qu'il arrive.
function eclatRestoreDialogs() {
    try { app.displayDialogs = (_eclatOldDialogs === null ? DialogModes.ALL : _eclatOldDialogs); } catch (e) {}
    _eclatOldDialogs = null;
    try {
        for (var i = app.documents.length - 1; i >= 0; i--) {
            var d = app.documents[i];
            if (d.name.indexOf("eclat_") === 0) d.close(SaveOptions.DONOTSAVECHANGES);
        }
    } catch (e2) {}
    return "OK";
}

function eclatExport(withSel) {
    try {
        if (!app.documents.length) return "ERR|Ouvrez d'abord une photo.";
        var doc = app.activeDocument;
        if (doc.mode != DocumentMode.RGB) return "ERR|Passez le document en mode RVB (menu Image > Mode > Couleurs RVB).";
        var bits = 8;
        if (doc.bitsPerChannel == BitsPerChannelType.SIXTEEN) bits = 16;
        if (doc.bitsPerChannel == BitsPerChannelType.THIRTYTWO) bits = 32;
        var stamp = (new Date().getTime());
        var path = Folder.temp.fsName + "/eclat_" + stamp + ".tif";
        var selPath = "";
        _quiet();
        // selection active (verres detoures au Lasso) : memorisee dans une couche
        var selCh = null;
        if (withSel && _hasSelection(doc)) {
            try { selCh = doc.channels.add(); selCh.name = "eclat_sel"; doc.selection.store(selCh); } catch (es) { selCh = null; }
        }
        var dup;
        try { dup = doc.duplicate("eclat_tmp", true); }
        catch (ed) { dup = doc.duplicate("eclat_tmp", false); }
        _dropPreview(dup);
        try { if (selCh) { selCh.remove(); doc.activeChannels = doc.componentChannels; } } catch (er) {}
        try { dup.flatten(); } catch (e1) {}
        if (bits == 32) { dup.bitsPerChannel = BitsPerChannelType.SIXTEEN; bits = 16; }
        var o = new TiffSaveOptions();
        o.imageCompression = TIFFEncoding.NONE;
        o.layers = false;
        o.alphaChannels = false;
        o.embedColorProfile = true;
        try { dup.saveAs(new File(path), o, true, Extension.LOWERCASE); }
        catch (es1) {
            // secours : PNG (lu de la même façon par le moteur)
            path = Folder.temp.fsName + "/eclat_" + stamp + ".png";
            dup.saveAs(new File(path), new PNGSaveOptions(), true, Extension.LOWERCASE);
        }
        if (selCh) {
            try {
                var ch = dup.channels.getByName("eclat_sel");
                var black = new SolidColor(); black.rgb.red = 0; black.rgb.green = 0; black.rgb.blue = 0;
                var white = new SolidColor(); white.rgb.red = 255; white.rgb.green = 255; white.rgb.blue = 255;
                dup.selection.selectAll(); dup.selection.fill(black);
                dup.selection.load(ch); dup.selection.fill(white);
                dup.selection.deselect();
                ch.remove();
                if (dup.bitsPerChannel != BitsPerChannelType.EIGHT) dup.bitsPerChannel = BitsPerChannelType.EIGHT;
                selPath = Folder.temp.fsName + "/eclat_" + stamp + "_sel.png";
                var po = new PNGSaveOptions();
                dup.saveAs(new File(selPath), po, true, Extension.LOWERCASE);
            } catch (e2) { selPath = ""; }
        }
        dup.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = doc;
        return "OK|" + path + "|" + bits + "|" + selPath;
    } catch (e) { return _err(e); }
}

// Pose l'image retouchee (PNG) sur un nouveau calque du document actif.
function eclatPlace(path, name, tmpIn, opacity) {
    try {
        var doc = app.activeDocument;
        _quiet();
        var f = new File(path);
        if (!f.exists) return "ERR|Resultat introuvable : " + path;
        var src = app.open(f);
        try { src.colorProfileName = doc.colorProfileName; } catch (e1) {}
        var lay = src.activeLayer;
        if (lay.isBackgroundLayer) { lay.isBackgroundLayer = false; }
        var nl;
        try { nl = _transfer(src, doc, lay); }
        finally { try { src.close(SaveOptions.DONOTSAVECHANGES); } catch (ec) {} try { app.activeDocument = doc; } catch (ea) {} }
        nl.name = name;
        if (opacity) { try { nl.opacity = Math.max(1, Math.min(100, Number(opacity))); } catch (eo) {} }
        doc.activeLayer = nl;
        try { f.remove(); } catch (e2) {}
        try { if (tmpIn) new File(tmpIn).remove(); } catch (e3) {}
        return "OK";
    } catch (e) { return _err(e); }
}

// Copie de l'image visible sur un calque, remplissage "Contenu pris en compte"
// dans la selection, puis masque limite a la zone corrigee.
function _contentAware(doc, name) {
    var tmp = doc.channels.add();
    tmp.name = "eclat_sel";
    doc.selection.store(tmp);
    doc.activeChannels = doc.componentChannels;
    doc.selection.selectAll();
    doc.selection.copy(true);
    doc.selection.deselect();
    var pasted = doc.paste();
    var lay = doc.activeLayer;
    lay.name = name;
    lay.translate(-lay.bounds[0].as("px"), -lay.bounds[1].as("px"));
    doc.selection.load(tmp);
    doc.selection.expand(new UnitValue(4, "px"));
    var d = new ActionDescriptor();
    d.putEnumerated(_c("Usng"), _c("FlCn"), _s("contentAware"));
    d.putBoolean(_s("contentAwareColorAdaptationFill"), true);
    d.putUnitDouble(_c("Opct"), _c("#Prc"), 100);
    d.putEnumerated(_c("Md  "), _c("BlnM"), _c("Nrml"));
    executeAction(_c("Fl  "), d, DialogModes.NO);
    var m = new ActionDescriptor();
    m.putClass(_c("Nw  "), _c("Chnl"));
    var r = new ActionReference();
    r.putEnumerated(_c("Chnl"), _c("Chnl"), _c("Msk "));
    m.putReference(_c("At  "), r);
    m.putEnumerated(_c("Usng"), _c("UsrM"), _c("RvlS"));
    executeAction(_c("Mk  "), m, DialogModes.NO);
    doc.selection.deselect();
    tmp.remove();
}

function eclatRemoveSelection(name) {
    try {
        if (!app.documents.length) return "ERR|Ouvrez d'abord une photo.";
        var doc = app.activeDocument;
        if (!_hasSelection(doc)) return "ERR|Faites d'abord une selection (outil Lasso) autour de l'element a supprimer.";
        _contentAware(doc, name);
        return "OK";
    } catch (e) { return _err(e); }
}

function eclatRemoveWithMask(maskPath, name, tmpIn) {
    try {
        var doc = app.activeDocument;
        _quiet();
        var mdoc = app.open(new File(maskPath));
        if (mdoc.mode != DocumentMode.GRAYSCALE) mdoc.changeMode(ChangeMode.GRAYSCALE);
        var ch = mdoc.channels[0].duplicate(doc);
        mdoc.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = doc;
        doc.activeChannels = doc.componentChannels;
        doc.selection.load(ch);
        ch.remove();
        _contentAware(doc, name);
        try { new File(maskPath).remove(); } catch (e2) {}
        try { if (tmpIn) new File(tmpIn).remove(); } catch (e3) {}
        return "OK";
    } catch (e) { return _err(e); }
}

function _collect(layers, prefix, out) {
    for (var i = 0; i < layers.length; i++) {
        var l = layers[i];
        if (l.name.indexOf(prefix) === 0) out.push(l);
        if (l.typename == "LayerSet") _collect(l.layers, prefix, out);
    }
    return out;
}

function eclatToggle(prefix) {
    try {
        if (!app.documents.length) return "ERR|Ouvrez d'abord une photo.";
        var ls = _collect(app.activeDocument.layers, prefix, []);
        if (!ls.length) return "NONE";
        var anyVisible = false;
        for (var i = 0; i < ls.length; i++) if (ls[i].visible) anyVisible = true;
        for (var j = 0; j < ls.length; j++) ls[j].visible = !anyVisible;
        return anyVisible ? "OFF" : "ON";
    } catch (e) { return _err(e); }
}

function eclatOpen(path) {
    try { _quiet(); app.open(new File(path)); return "OK"; } catch (e) { return _err(e); }
}

function eclatSaveJpgAndClose(path) {
    try {
        var doc = app.activeDocument;
        var dup = doc.duplicate("eclat_export", true);
        try { dup.flatten(); } catch (e1) {}
        if (dup.bitsPerChannel != BitsPerChannelType.EIGHT) dup.bitsPerChannel = BitsPerChannelType.EIGHT;
        var o = new JPEGSaveOptions();
        o.quality = 12;
        o.embedColorProfile = true;
        dup.saveAs(new File(path), o, true, Extension.LOWERCASE);
        dup.close(SaveOptions.DONOTSAVECHANGES);
        doc.close(SaveOptions.DONOTSAVECHANGES);
        return "OK";
    } catch (e) { return _err(e); }
}

function eclatCloseActive() {
    try { if (app.documents.length) app.activeDocument.close(SaveOptions.DONOTSAVECHANGES); return "OK"; } catch (e) { return _err(e); }
}

// ---------------------------------------------------------------- apercu en direct
function eclatExportPreview(maxSide) {
    var oldUnits = app.preferences.rulerUnits;
    try {
        if (!app.documents.length) return "ERR|Ouvrez d'abord une photo.";
        var doc = app.activeDocument;
        _quiet();
        app.preferences.rulerUnits = Units.PIXELS;
        var dup = doc.duplicate("eclat_apercu", true);
        _dropPreview(dup);
        try { dup.flatten(); } catch (e1) {}
        if (dup.mode != DocumentMode.RGB) dup.changeMode(ChangeMode.RGB);
        if (dup.bitsPerChannel != BitsPerChannelType.EIGHT) dup.bitsPerChannel = BitsPerChannelType.EIGHT;
        var w = dup.width.value, hh = dup.height.value;
        var k = maxSide / Math.max(w, hh);
        if (maxSide > 0 && k < 1) dup.resizeImage(new UnitValue(Math.round(w * k), "px"), new UnitValue(Math.round(hh * k), "px"), null, ResampleMethod.BICUBIC);
        var path = Folder.temp.fsName + "/eclat_apercu_" + (new Date().getTime()) + ".jpg";
        var o = new JPEGSaveOptions(); o.quality = 10; o.embedColorProfile = true;
        dup.saveAs(new File(path), o, true, Extension.LOWERCASE);
        dup.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = doc;
        app.preferences.rulerUnits = oldUnits;
        return "OK|" + path + "|" + doc.name;
    } catch (e) { try { app.preferences.rulerUnits = oldUnits; } catch (e2) {} return _err(e); }
}

function eclatDocName() {
    try {
        if (!app.documents.length) return "OK|";
        var d = app.activeDocument;
        if (_isTempDoc(d)) return "OK|__occupe__";
        return "OK|" + d.name;
    } catch (e) { return _err(e); }
}

// ---------------------------------------------------------------- apercu sur la photo (calque temporaire)
// Calques officiels masques pendant l'apercu (le reglage en cours les remplace).
if (typeof $.global.__dzHidden === "undefined") $.global.__dzHidden = {};
var DZ_PV_NAME = "";

function _dropPreview(d) {
    if (!DZ_PV_NAME) return;
    try { _removeNamed(d, DZ_PV_NAME); } catch (e) {}
}

function _allLayers(layers, out) {
    for (var i = 0; i < layers.length; i++) {
        out.push(layers[i]);
        if (layers[i].typename == "LayerSet") _allLayers(layers[i].layers, out);
    }
    return out;
}

// Masque (sans supprimer) les calques officiels dont le nom est dans la liste.
// Les calques deja masques par l'utilisateur ne sont pas touches.
function eclatHideLayers(namesJoined) {
    try {
        if (!app.documents.length) return "OK|0";
        var doc = app.activeDocument, key = doc.name;
        var names = namesJoined ? String(namesJoined).split("||") : [];
        var rec = $.global.__dzHidden[key] || [];
        var ls = _allLayers(doc.layers, []), n = 0;
        for (var i = 0; i < ls.length; i++) {
            var l = ls[i];
            for (var j = 0; j < names.length; j++) {
                if (l.name == names[j] && l.visible) { l.visible = false; rec.push({ id: l.id, name: l.name }); n++; }
            }
        }
        $.global.__dzHidden[key] = rec;
        return "OK|" + n;
    } catch (e) { return _err(e); }
}

// Rend visibles les calques masques pour l'apercu, sauf ceux de la liste « keep ».
// forget=1 : on oublie simplement (le calque a ete remplace par une retouche officielle).
function eclatRestoreHidden(keepJoined, forgetJoined) {
    try {
        if (!app.documents.length) return "OK";
        var doc = app.activeDocument, key = doc.name;
        var keep = keepJoined ? String(keepJoined).split("||") : [];
        var forget = forgetJoined ? String(forgetJoined).split("||") : [];
        var rec = $.global.__dzHidden[key] || [], left = [];
        var ls = _allLayers(doc.layers, []);
        for (var r = 0; r < rec.length; r++) {
            var it = rec[r], k, keepIt = false, forgetIt = false;
            for (k = 0; k < keep.length; k++) if (keep[k] == it.name) keepIt = true;
            for (k = 0; k < forget.length; k++) if (forget[k] == it.name) forgetIt = true;
            if (keepIt) { left.push(it); continue; }
            if (forgetIt) continue;
            for (var i = 0; i < ls.length; i++) {
                try { if (ls[i].id == it.id) { ls[i].visible = true; break; } } catch (e1) {}
            }
        }
        $.global.__dzHidden[key] = left;
        return "OK";
    } catch (e) { return _err(e); }
}

// suspendHistory peut rétablir la visibilité des calques : on remasque ceux de l'aperçu
function _reapplyHidden(doc) {
    try {
        var rec = $.global.__dzHidden[doc.name] || [];
        if (!rec.length) return;
        var ls = _allLayers(doc.layers, []);
        for (var r = 0; r < rec.length; r++) {
            for (var i = 0; i < ls.length; i++) {
                try { if (ls[i].id == rec[r].id) { if (ls[i].visible) ls[i].visible = false; break; } } catch (e1) {}
            }
        }
    } catch (e) {}
}

function eclatDebugVis(name) {
    try {
        var doc = app.activeDocument, ls = _allLayers(doc.layers, []), out = [];
        for (var i = 0; i < ls.length; i++) if (ls[i].name == name) out.push(ls[i].id + ":" + ls[i].visible);
        var rec = $.global.__dzHidden[doc.name] || [], ids = [];
        for (var r = 0; r < rec.length; r++) ids.push(rec[r].id);
        return "OK|" + doc.name + "|" + out.join(",") + "|rec=" + ids.join(",");
    } catch (e) { return _err(e); }
}

function eclatSetPreviewOpacity(name, opacity) {
    try {
        if (!app.documents.length) return "OK";
        var doc = app.activeDocument;
        for (var i = 0; i < doc.layers.length; i++) {
            if (doc.layers[i].name == name) doc.layers[i].opacity = Math.max(1, Math.min(100, Number(opacity) || 100));
        }
        return "OK";
    } catch (e) { return _err(e); }
}
var _ECLAT_PV = { path: "", name: "", opacity: 100 };

function _removeNamed(doc, name) {
    for (var i = doc.layers.length - 1; i >= 0; i--) {
        try { if (doc.layers[i].name == name) doc.layers[i].remove(); } catch (e) {}
    }
}

function eclatRemovePreviewLayer(name) {
    // le calque d'aperçu provisoire est retiré de TOUTES les photos ouvertes
    // (on a pu changer de photo entre-temps) ; la photo active est rétablie
    try {
        if (!app.documents.length) return "OK";
        var active = app.activeDocument;
        _ECLAT_PV.name = name; DZ_PV_NAME = name;
        for (var k = 0; k < app.documents.length; k++) {
            var doc = app.documents[k], found = false;
            for (var i = 0; i < doc.layers.length; i++) if (doc.layers[i].name == name) { found = true; break; }
            if (!found) continue;
            if (doc != app.activeDocument) app.activeDocument = doc;
            doc.suspendHistory("Diizzy Edit - fin de l'apercu", "_removeNamed(app.activeDocument, _ECLAT_PV.name)");
            _reapplyHidden(doc);
        }
        if (app.activeDocument != active) app.activeDocument = active;
        return "OK";
    } catch (e) { return _err(e); }
}

// Fichiers temporaires du plugin (jamais une photo de l'utilisateur)
function _isTempDoc(d) {
    var n = String(d.name);
    if (!/^eclat_/i.test(n)) return false;          // toutes les images du plugin commencent par « eclat_ »
    var path = null;
    try { path = d.fullName; } catch (e) { path = null; } // copie de travail jamais enregistrée
    if (path === null) return true;
    try { return path.parent.fsName.toLowerCase() == Folder.temp.fsName.toLowerCase(); } catch (e2) { return false; }
}

// Ferme UNIQUEMENT les documents temporaires du plugin, sans enregistrer.
function eclatCloseTempDocs() {
    try {
        for (var i = app.documents.length - 1; i >= 0; i--) {
            var d = app.documents[i];
            if (_isTempDoc(d)) d.close(SaveOptions.DONOTSAVECHANGES);
        }
        return "OK";
    } catch (e) { return _err(e); }
}

function _showPrev() {
    var doc = _ECLAT_PV.doc;
    var oldUnits = app.preferences.rulerUnits;
    app.preferences.rulerUnits = Units.PIXELS;
    var src = null;
    try {
        _removeNamed(doc, _ECLAT_PV.name);
        var keepActive = doc.activeLayer;
        src = app.open(new File(_ECLAT_PV.path));
        try { src.colorProfileName = doc.colorProfileName; } catch (e1) {}
        var cropped = (_ECLAT_PV.x0 >= 0 && _ECLAT_PV.y0 >= 0);
        if (!cropped && (src.width.value != doc.width.value || src.height.value != doc.height.value)) {
            src.resizeImage(new UnitValue(doc.width.value, "px"), new UnitValue(doc.height.value, "px"), null,
                            _ECLAT_PV.fast ? ResampleMethod.BILINEAR : ResampleMethod.BICUBIC);
        }
        var lay = src.activeLayer;
        if (lay.isBackgroundLayer) lay.isBackgroundLayer = false;
        var nl = _transfer(src, doc, lay);
        src.close(SaveOptions.DONOTSAVECHANGES);
        src = null;
        app.activeDocument = doc;
        if (cropped) {
            // zone retouchée posée exactement à sa place (pleine résolution, aucun agrandissement)
            var b = nl.bounds;
            nl.translate(new UnitValue(_ECLAT_PV.x0 - b[0].value, "px"), new UnitValue(_ECLAT_PV.y0 - b[1].value, "px"));
        }
        nl.name = _ECLAT_PV.name;
        nl.opacity = _ECLAT_PV.opacity;
        try { if (keepActive.visible) doc.activeLayer = keepActive; } catch (e2) {}
    } finally {
        // quoi qu'il arrive : l'image temporaire est refermée, la photo redevient active
        if (src !== null) { try { src.close(SaveOptions.DONOTSAVECHANGES); } catch (e3) {} }
        try { app.activeDocument = doc; } catch (e4) {}
        app.preferences.rulerUnits = oldUnits;
    }
}

function eclatShowPreviewLayer(path, name, opacity, fast, docName, x0, y0) {
    try {
        if (!app.documents.length) return "ERR|Ouvrez d'abord une photo.";
        _quiet();
        // la photo visée est retrouvée par son nom (jamais un document temporaire)
        var target = null;
        for (var i = 0; i < app.documents.length; i++) {
            var d = app.documents[i];
            if (!_isTempDoc(d) && (!docName || d.name == docName)) { target = d; if (d.name == docName) break; }
        }
        if (target === null) return "ERR|Photo introuvable pour l'aperçu.";
        app.activeDocument = target;
        _ECLAT_PV.doc = target;
        _ECLAT_PV.path = path; _ECLAT_PV.name = name; DZ_PV_NAME = name; _ECLAT_PV.opacity = Math.max(1, Math.min(100, Number(opacity) || 100));
        _ECLAT_PV.fast = !!fast;
        _ECLAT_PV.x0 = (x0 === undefined || x0 === null) ? -1 : Number(x0);
        _ECLAT_PV.y0 = (y0 === undefined || y0 === null) ? -1 : Number(y0);
        try {
            target.suspendHistory("Diizzy Edit - apercu", "_showPrev()");
            _reapplyHidden(target);
        } finally {
            eclatCloseTempDocs();
        }
        return "OK";
    } catch (e) { return _err(e); }
}


// Calques de Dodge & Burn manuel (méthode des retoucheurs)
function _grayLayer(doc, parent, name) {
    var l = parent.artLayers.add();
    l.name = name;
    doc.activeLayer = l;
    var g = new SolidColor(); g.rgb.red = 128; g.rgb.green = 128; g.rgb.blue = 128;
    doc.selection.selectAll(); doc.selection.fill(g); doc.selection.deselect();
    l.blendMode = BlendMode.SOFTLIGHT;
    return l;
}
function eclatDodgeBurnLayers() {
    try {
        if (!app.documents.length) return "ERR|Ouvrez d'abord une photo.";
        var doc = app.activeDocument;
        var grp = doc.layerSets.add();
        grp.name = "Dodge & Burn";
        // aide visuelle : noir & blanc (masquée) pour bien voir les volumes
        var help = grp.artLayers.add();
        help.name = "Aide visuelle N&B (afficher pour peindre)";
        doc.activeLayer = help;
        var k = new SolidColor(); k.rgb.red = 0; k.rgb.green = 0; k.rgb.blue = 0;
        doc.selection.selectAll(); doc.selection.fill(k); doc.selection.deselect();
        help.blendMode = BlendMode.COLORBLEND;
        help.visible = false;
        var burn = _grayLayer(doc, grp, "Burn (peindre en noir, 3-8 %)");
        var dodge = _grayLayer(doc, grp, "Dodge (peindre en blanc, 3-8 %)");
        help.move(grp, ElementPlacement.PLACEATBEGINNING);
        doc.activeLayer = dodge;
        var w = new SolidColor(); w.rgb.red = 255; w.rgb.green = 255; w.rgb.blue = 255;
        app.foregroundColor = w; app.backgroundColor = k;
        try { app.currentTool = "paintbrushTool"; } catch (et) {}
        return "OK|";
    } catch (e) { return _err(e); }
}

// Avant / apres de l'apercu provisoire : masque ou affiche le calque d'apercu
// (les calques officiels des reglages en cours restent masques : on voit l'« avant »)
function eclatPreviewVisible(name, vis) {
    try {
        if (!app.documents.length) return "OK";
        var doc = app.activeDocument, n = 0;
        for (var i = 0; i < doc.layers.length; i++) {
            if (doc.layers[i].name == name) { doc.layers[i].visible = !!vis; n++; }
        }
        return "OK|" + n;
    } catch (e) { return _err(e); }
}

// Pose le calque de couleur (Vetements / Cheveux) avec un MASQUE modifiable :
// blanc = couleur appliquee, noir = couleur d'origine. Le photographe peut
// peindre en blanc sur le masque pour ajouter une partie oubliee.
function eclatPlaceMasked(path, name, maskPath, opacity) {
    try {
        var r = eclatPlace(path, name, "", opacity);
        if (String(r).indexOf("ERR") === 0) return r;
        var doc = app.activeDocument;
        var lay = doc.activeLayer;
        _quiet();
        var mf = new File(maskPath);
        if (!mf.exists) return "OK|sans masque";
        var mdoc = app.open(mf);
        if (mdoc.mode != DocumentMode.GRAYSCALE) mdoc.changeMode(ChangeMode.GRAYSCALE);
        try { if (mdoc.bitsPerChannel != doc.bitsPerChannel) mdoc.bitsPerChannel = doc.bitsPerChannel; } catch (eb) {}
        var ch = mdoc.channels[0].duplicate(doc);
        mdoc.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = doc;
        doc.activeChannels = doc.componentChannels;
        doc.activeLayer = lay;
        var how = "RvlS";
        try { doc.selection.load(ch); } catch (el) { how = "HdAl"; }
        if (how == "RvlS" && !_hasSelection(doc)) how = "HdAl";
        var m = new ActionDescriptor();
        m.putClass(_c("Nw  "), _c("Chnl"));
        var rr = new ActionReference();
        rr.putEnumerated(_c("Chnl"), _c("Chnl"), _c("Msk "));
        m.putReference(_c("At  "), rr);
        m.putEnumerated(_c("Usng"), _c("UsrM"), _c(how));
        executeAction(_c("Mk  "), m, DialogModes.NO);
        try { doc.selection.deselect(); } catch (ed) {}
        try { ch.remove(); } catch (ec) {}
        try { mf.remove(); } catch (ef) {}
        return "OK";
    } catch (e) { return _err(e); }
}

// Œil d'un onglet : cache / montre les calques officiels donnés (avant / après)
function eclatToggleLayers(namesJoined) {
    try {
        if (!app.documents.length) return "ERR|Ouvrez d'abord une photo.";
        var names = namesJoined ? String(namesJoined).split("||") : [];
        var ls = _allLayers(app.activeDocument.layers, []), found = [];
        for (var i = 0; i < ls.length; i++) {
            for (var j = 0; j < names.length; j++) if (ls[i].name == names[j]) found.push(ls[i]);
        }
        if (!found.length) return "NONE";
        var anyVisible = false;
        for (var k = 0; k < found.length; k++) if (found[k].visible) anyVisible = true;
        for (var m = 0; m < found.length; m++) found[m].visible = !anyVisible;
        return anyVisible ? "OFF" : "ON";
    } catch (e) { return _err(e); }
}


// Studio : ouvre la photo d'origine et pose la retouche (pleine résolution) en calque au-dessus
function eclatStudioOpen(orig, res, name, opacity) {
    try {
        _quiet();
        var doc = app.open(new File(orig));
        var src = app.open(new File(res));
        var lay = src.activeLayer;
        if (lay.isBackgroundLayer) lay.isBackgroundLayer = false;
        var nl;
        try { nl = _transfer(src, doc, lay); }
        finally { try { src.close(SaveOptions.DONOTSAVECHANGES); } catch (ec) {} try { app.activeDocument = doc; } catch (ea) {} }
        nl.name = name;
        try { nl.opacity = Math.max(1, Math.min(100, Number(opacity) || 100)); } catch (eo) {}
        return "OK|" + doc.name;
    } catch (e) { return _err(e); }
}

// Studio : développe un fichier RAW avec Camera Raw (réglages par défaut de l'appareil
// ou ceux déjà faits dans Lightroom / Camera Raw via le fichier .xmp), sans fenêtre,
// et l'enregistre en TIFF pour la retouche
function eclatRawToTiff(raw, out, work, full) {
    var d = null;
    try {
        _quiet();
        var f = new File(raw);
        if (!f.exists) return "ERR|RAW introuvable : " + raw;
        d = app.open(f);
        var o = new TiffSaveOptions();
        o.imageCompression = TIFFEncoding.NONE;
        o.layers = false;
        o.embedColorProfile = true;
        d.saveAs(new File(out), o, true, Extension.LOWERCASE);
        var W0 = d.width.as("px"), H0 = d.height.as("px");
        if (work || full) {
            try {
                try { d.convertProfile("sRGB IEC61966-2.1", Intent.RELATIVECOLORIMETRIC, true, false); } catch (ep) {}
                if (d.bitsPerChannel != BitsPerChannelType.EIGHT) d.bitsPerChannel = BitsPerChannelType.EIGHT;
                var j = new JPEGSaveOptions(); j.quality = 11; j.embedColorProfile = true;
                // copie pleine taille : affichage net quand on zoome dans le Studio
                if (full) d.saveAs(new File(full), j, true, Extension.LOWERCASE);
                // copie de travail pour l'aperçu : 2000 px
                if (work) {
                    var k = 2000 / Math.max(W0, H0);
                    if (k < 1) d.resizeImage(UnitValue(Math.round(W0 * k), "px"), UnitValue(Math.round(H0 * k), "px"), d.resolution, ResampleMethod.BICUBIC);
                    var j2 = new JPEGSaveOptions(); j2.quality = 10; j2.embedColorProfile = true;
                    d.saveAs(new File(work), j2, true, Extension.LOWERCASE);
                }
            } catch (ew) {}
        }
        d.close(SaveOptions.DONOTSAVECHANGES);
        return "OK|" + out + "|" + W0 + "|" + H0;
    } catch (e) { try { if (d) d.close(SaveOptions.DONOTSAVECHANGES); } catch (ec) {} return _err(e); }
}

// Studio : recadrage du document actif (rectangle en proportions 0..1)
function eclatCropDoc(x, y, w, h) {
    try {
        var d = app.activeDocument, W = d.width.as("px"), H = d.height.as("px");
        var l = Math.round(x * W), t = Math.round(y * H), r = Math.round((x + w) * W), b = Math.round((y + h) * H);
        if (r - l < 2 || b - t < 2) return "OK|";
        d.crop([UnitValue(l, "px"), UnitValue(t, "px"), UnitValue(r, "px"), UnitValue(b, "px")]);
        return "OK|" + d.name;
    } catch (e) { return _err(e); }
}
