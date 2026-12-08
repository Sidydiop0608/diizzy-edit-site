"""Moteur Éclat Retouche — serveur local (127.0.0.1 uniquement).
Le plugin Photoshop lui envoie l'image, il renvoie l'image retouchée.
Aucune photo ne quitte l'ordinateur."""
import os
import sys
import json
import logging
import traceback
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from flask import Flask, request, Response  # noqa: E402
from eclat import pipeline  # noqa: E402
from eclat.analysis import models_status  # noqa: E402
from eclat import licence  # noqa: E402
from eclat import diagnostic  # noqa: E402

PORT = int(os.environ.get('ECLAT_PORT', '47821'))
LOG = os.path.join(HERE, 'moteur.log')
logging.basicConfig(filename=LOG, level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')

app = Flask(__name__)
_busy = threading.Lock()  # une seule retouche à la fois
app.config['MAX_CONTENT_LENGTH'] = 1024 * 1024 * 1024  # 1 Go (images 16 bits très grandes)


@app.after_request
def cors(resp):
    resp.headers['Access-Control-Allow-Origin'] = '*'
    resp.headers['Access-Control-Allow-Headers'] = 'Content-Type'
    resp.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    return resp


@app.route('/health', methods=['GET'])
def health():
    st = models_status()
    lok, linfo = licence.status()
    return Response(json.dumps({'ok': True, 'version': pipeline.VERSION, 'build': pipeline.BUILD, 'occupe': _busy.locked(), 'modeles': st,
                                'licence': {'ok': lok, 'info': linfo if lok else None,
                                            'message': None if lok else linfo, 'code': licence.machine_code()}},
                               ensure_ascii=False),
                    mimetype='application/json')


def _no_licence():
    ok, msg = licence.status()
    if ok:
        return None
    return Response(json.dumps({'erreur': 'Licence requise : ' + str(msg), 'licence': False}, ensure_ascii=False),
                    status=403, mimetype='application/json')


@app.route('/licence', methods=['GET', 'POST', 'OPTIONS'])
def licence_route():
    if request.method == 'OPTIONS':
        return Response('')
    if request.method == 'POST':
        key = (request.get_json(force=True, silent=True) or {}).get('cle', '')
        ok, info = licence.activate(key)
        logging.info('Activation de licence : %s', 'OK' if ok else 'refusée')
        body = {'ok': ok, 'info': info if ok else None, 'message': None if ok else info, 'code': licence.machine_code()}
        return Response(json.dumps(body, ensure_ascii=False), status=200 if ok else 400, mimetype='application/json')
    ok, info = licence.status()
    return Response(json.dumps({'ok': ok, 'info': info if ok else None, 'message': None if ok else info,
                                'code': licence.machine_code()}, ensure_ascii=False), mimetype='application/json')


@app.route('/process', methods=['POST', 'OPTIONS'])
def process():
    if request.method == 'OPTIONS':
        return Response('')
    refus = _no_licence()
    if refus is not None:
        return refus
    try:
        if not _busy.acquire(blocking=False):
            return Response(json.dumps({'erreur': 'Une retouche est déjà en cours, patientez.'}, ensure_ascii=False),
                            status=429, mimetype='application/json')
        try:
            logging.info('Retouche : début')
            out = pipeline.run(request.get_data())
            logging.info('Retouche : terminée')
        finally:
            _busy.release()
        return Response(out, mimetype='application/octet-stream')
    except Exception as e:
        logging.error(traceback.format_exc())
        return Response(json.dumps({'erreur': str(e)}, ensure_ascii=False), status=500,
                        mimetype='application/json')


@app.route('/process_file', methods=['POST', 'OPTIONS'])
def process_file():
    if request.method == 'OPTIONS':
        return Response('')
    refus = _no_licence()
    if refus is not None:
        return refus
    try:
        if not _busy.acquire(blocking=False):
            return Response(json.dumps({'erreur': 'Une retouche est déjà en cours, patientez.'}, ensure_ascii=False),
                            status=429, mimetype='application/json')
        try:
            logging.info('Retouche : début')
            info = pipeline.run_file(request.get_json(force=True))
            logging.info('Retouche : terminée')
        finally:
            _busy.release()
        return Response(json.dumps(info, ensure_ascii=False), mimetype='application/json')
    except Exception as e:
        logging.error(traceback.format_exc())
        return Response(json.dumps({'erreur': str(e)}, ensure_ascii=False), status=500,
                        mimetype='application/json')


@app.route('/analyse', methods=['POST', 'OPTIONS'])
def analyse():
    """Diagnostic de la photo ouverte : type de photo, constats, réglages conseillés."""
    if request.method == 'OPTIONS':
        return Response('')
    refus = _no_licence()
    if refus is not None:
        return refus
    if _busy.locked():
        return Response(json.dumps({'erreur': 'Une retouche est en cours, le diagnostic suivra.'}, ensure_ascii=False),
                        status=429, mimetype='application/json')
    try:
        meta = request.get_json(force=True) or {}
        res = diagnostic.diagnose_file(meta['input'])
        logging.info('Diagnostic : %s, %s', res.get('type'), res.get('lieu'))
        return Response(json.dumps(res, ensure_ascii=False), mimetype='application/json')
    except Exception as e:
        logging.error(traceback.format_exc())
        return Response(json.dumps({'erreur': str(e)}, ensure_ascii=False), status=500, mimetype='application/json')


@app.route('/quit', methods=['POST', 'OPTIONS'])
def quit_engine():
    # arrêt demandé par le panneau (Windows et Mac) : réponse envoyée, puis fin du processus
    if request.method == 'OPTIONS':
        return Response('')
    logging.info('Arrêt demandé par le panneau')
    threading.Timer(0.3, lambda: os._exit(0)).start()
    return Response(json.dumps({'ok': True}), mimetype='application/json')


def main():
    logging.info('Démarrage du moteur sur le port %s', PORT)
    models_status()  # charge les modèles au démarrage
    try:
        from waitress import serve
        serve(app, host='127.0.0.1', port=PORT, threads=6, max_request_body_size=1024 ** 3)
    except ImportError:
        app.run(host='127.0.0.1', port=PORT, threaded=False)


if __name__ == '__main__':
    main()
