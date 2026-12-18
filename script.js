document.addEventListener('DOMContentLoaded', () => {

    // ========= VARIABLES GLOBALES =========
    let timerId;
    let matchTimeInSeconds = 180;
    let isTimerRunning = false;
    let isMedicalBreak = false;
    let currentMatchScoreLeft = 0;
    let currentMatchScoreRight = 0;
    let medicalTimerId;
    //========= Variable pour le mode équipe =========
    let isTeamMode = false;
    let relayTouches = 0;
    let relayPauseTimerId;
    let relayPauseTimeRemaining = 0; // temps restant chrono réflexion (pour le cast TV)
    let relayScoreLeft  = 0;  // Points marqués pendant le relais en cours
    let relayScoreRight = 0;


    const scoreHistory = [];
    const MAX_HISTORY_SIZE = 30;

    //========= Journal du match (statistiques / export) =========
    const matchLog = [];          // une entrée par événement (voir logEvent)
    let logSeq = 0;               // numéro d'ordre des entrées
    let matchRunSeconds = 0;      // temps de combat réellement écoulé (chrono en marche)
    let matchStartedAt = null;    // date du premier START / premier événement
    let relayIndex = 1;           // numéro du relais en cours (mode équipe)
    let salvoArmed = null;        // 'left' | 'right' : salve en cours de saisie pour ce tireur
    const salvoBuffer = [];       // cibles de la salve en cours de saisie (1, 3, 5), pas encore comptées
    const TARGET_LETTERS = { 1: 'A', 3: 'B', 5: 'C' };
    const CARD_LABELS = { white: 'blanc', yellow: 'jaune', red: 'rouge', black: 'noir' };
    const LOG_TYPE_LABELS = {
        point: 'Point', faute: 'Faute', carton_E: 'Carton E', sortie: "Sortie d'aire",
        riposte: 'Bonus Riposte', pause: 'Pause', fin_relais: 'Fin de relais',
        fin_temps: 'Fin du temps', elimination: 'Élimination', annulation: 'Annulation',
        salve: 'Salve'
    };

    const penalties = {
        left:  { group1: 0, group2: 0, group3: 0, group4: 0 },
        right: { group1: 0, group2: 0, group3: 0, group4: 0 }
    };

const teamPenaltiesE = {
    left: { group1: 0, group2: 0, white: 0, yellow: 0, group3: 0, red: 0 },
    right: { group1: 0, group2: 0, white: 0, yellow: 0, group3: 0, red: 0 }
};

    // ========= PARAMÈTRES (localStorage « asl_settings », JSON versionné) =========
    // Profils d'équipe : pour en ajouter un, il suffit d'ajouter une entrée ici.
    const PROFILES = {
        standard: {
            label: 'Standard ASL-FFE',
            touchesPerRelay:    5,   // touches validées par relais
            pauseSeconds:       60,  // pause de réflexion entre relais
            exitPenaltyPoints:  3,   // sortie d'aire : points donnés à l'adversaire
            riposteBonusPoints: 2,   // bonus Riposte (bouton masqué dans ce profil)
            showRiposte:        false
        },
        amazones: {
            label: 'La Riposte des Amazones',
            touchesPerRelay:    5,
            pauseSeconds:       60,
            exitPenaltyPoints:  3,
            riposteBonusPoints: 2,
            showRiposte:        true
        }
    };
    // Valeurs numériques d'un profil réglables dans le panneau : [min, max]
    const TEAM_VALUE_LIMITS = {
        touchesPerRelay:    [1, 50],
        pauseSeconds:       [5, 600],
        exitPenaltyPoints:  [0, 20],
        riposteBonusPoints: [0, 20]
    };

    const SETTINGS_KEY = 'asl_settings';
    const SETTINGS_VERSION = 1;
    const DEFAULT_SETTINGS = {
        version:    SETTINGS_VERSION,
        mode:       'duel',      // 'duel' | 'team'
        profile:    'standard',  // clé de PROFILES
        cardsE:     'white',     // 'white' (Blanc E uniquement) | 'all' (tous les cartons E)
        teamValues: {},          // surcharges des valeurs du profil (vide = valeurs du profil)
        sound:      false,       // désactivé par défaut
        vibration:  false,       // désactivé par défaut
        salvoStats: false,       // statistiques des salves (mode Duel, entraînement)
        wakeLock:   true         // Garder l'écran allumé (activé par défaut)
    };
    const settings = loadSettings();

    function loadSettings() {
        const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
        try {
            const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
            if (raw && typeof raw === 'object') {
                Object.keys(DEFAULT_SETTINGS).forEach(k => {
                    if (k !== 'version' && raw[k] !== undefined && raw[k] !== null && typeof raw[k] === typeof DEFAULT_SETTINGS[k]) s[k] = raw[k];
                });
            }
        } catch (e) { console.warn('[Paramètres] Lecture impossible, valeurs par défaut utilisées', e); }
        // Validation des valeurs énumérées
        if (!['duel', 'team'].includes(s.mode))  s.mode = DEFAULT_SETTINGS.mode;
        if (!PROFILES[s.profile])                s.profile = DEFAULT_SETTINGS.profile;
        if (!['white', 'all'].includes(s.cardsE)) s.cardsE = DEFAULT_SETTINGS.cardsE;
        const tv = {};
        Object.keys(TEAM_VALUE_LIMITS).forEach(k => {
            const v = s.teamValues ? parseInt(s.teamValues[k], 10) : NaN;
            if (Number.isFinite(v)) tv[k] = clampTeamValue(k, v);
        });
        s.teamValues = tv;
        s.version = SETTINGS_VERSION;
        return s;
    }

    function clampTeamValue(key, v) {
        const [min, max] = TEAM_VALUE_LIMITS[key];
        return Math.min(max, Math.max(min, v));
    }

    // Valeurs effectives du profil d'équipe actif (profil + surcharges)
    function getTeamValues() {
        const profile = PROFILES[settings.profile] || PROFILES.standard;
        const v = {};
        Object.keys(TEAM_VALUE_LIMITS).forEach(k => {
            v[k] = (settings.teamValues && settings.teamValues[k] !== undefined) ? settings.teamValues[k] : profile[k];
        });
        v.showRiposte = !!profile.showRiposte;
        return v;
    }

    function saveSettings() {
        try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }
        catch (e) { console.warn('[Paramètres] Sauvegarde impossible', e); }
    }

    // ========= SÉLECTION DOM =========
    const matchChronoDisplay   = document.getElementById('matchChrono');
    const customTimeBtn        = document.getElementById('customTimeBtn');
    const quickTimer30s        = document.getElementById('quickTimer30s');
    const startStopButton      = document.getElementById('startStopButton');
    const resetBtn             = document.getElementById('resetBtn');
    const leftScoreDisplay     = document.getElementById('scoreLeft');
    const rightScoreDisplay    = document.getElementById('scoreRight');
    const chronoControls       = document.getElementById('chronoControls');
    const medicalOverlay       = document.getElementById('medicalOverlay');
    const medicalChronoDisplay = document.getElementById('medicalChrono');
    const closeMedicalBtn      = document.getElementById('closeMedicalBtn');
    const undoBtn              = document.getElementById('undoBtn');
    const faultButtons         = document.querySelectorAll('.fault-btn');
    const pointButtons         = document.querySelectorAll('.point-btn');
    const castBtn              = document.getElementById('castBtn');
    
    // Éléments Gamification & Reset
    const leftNameInput        = document.getElementById('leftName');
    const rightNameInput       = document.getElementById('rightName');
    const resetModal           = document.getElementById('resetModal');
    const yesResetBtn          = document.getElementById('yesResetBtn');
    const noResetBtn           = document.getElementById('noResetBtn');
    const shareCardBtn         = document.getElementById('shareCardBtn');

    // Sauvegarde des noms dans le localStorage
    if(leftNameInput && rightNameInput) {
        leftNameInput.value = localStorage.getItem('asl-leftName') || '';
        rightNameInput.value = localStorage.getItem('asl-rightName') || '';
        leftNameInput.addEventListener('input', () => { localStorage.setItem('asl-leftName', leftNameInput.value); broadcastState(); });
        rightNameInput.addEventListener('input', () => { localStorage.setItem('asl-rightName', rightNameInput.value); broadcastState(); });
    }

    // ========= PWA — Installation =========
    let deferredInstallPrompt = null;
    const installBanner = document.getElementById('pwaInstallBanner');
    const installBtn    = document.getElementById('pwaInstallBtn');
    const dismissBtn    = document.getElementById('pwaDismissBtn');

    // Enregistrement du service worker : voir « MISE À JOUR DE L'APPLICATION » plus bas

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        setTimeout(() => {
            if (installBanner) installBanner.style.display = 'flex';
        }, 2000);
    });

    if (installBtn) {
        installBtn.addEventListener('click', async () => {
            if (!deferredInstallPrompt) return;
            installBanner.style.display = 'none';
            deferredInstallPrompt.prompt();
            await deferredInstallPrompt.userChoice;
            deferredInstallPrompt = null;
        });
    }

    if (dismissBtn) { dismissBtn.addEventListener('click', () => { installBanner.style.display = 'none'; }); }
    window.addEventListener('appinstalled', () => { if (installBanner) installBanner.style.display = 'none'; deferredInstallPrompt = null; });

    // ========= OBS STREAMING =========
    let obsWs = null;
    let obsConnected = false;
    let obsArenaId = 1;

    function connectOBS(ip, arenaId) {
        obsArenaId = arenaId;
        if (obsWs) { obsWs.close(); obsWs = null; }

        // Le navigateur bloque ws:// depuis une page HTTPS (Mixed Content).
        // On détecte ce cas et on informe l'utilisateur.
        if (window.location.protocol === 'https:') {
            updateOBSStatus('https-block');
            const httpUrl = 'http://' + window.location.host + window.location.pathname;
            const obsMsg = [
                '⚠ Connexion OBS impossible',
                '',
                'Le site est en HTTPS mais le serveur OBS tourne en HTTP local.',
                'Le navigateur bloque cette connexion.',
                '',
                'Solution : ouvre le répéteur via HTTP :',
                httpUrl
            ].join('\n');
            showNotification(obsMsg, 'yellow');
            return;
        }

        const url = `ws://${ip}:3000?role=tablet&arena=${arenaId}`;
        obsWs = new WebSocket(url);
        obsWs.onopen  = () => {
            obsConnected = true;
            updateOBSStatus('connected');
            // Envoie l'état complet immédiatement à la connexion
            broadcastStateToOBS();
            // Puis un second envoi après 500ms pour s'assurer que le serveur est prêt
            setTimeout(broadcastStateToOBS, 500);
        };
        obsWs.onclose = () => { obsConnected = false; updateOBSStatus('disconnected'); };
        obsWs.onerror = () => { obsConnected = false; updateOBSStatus('error'); };
    }

    function broadcastStateToOBS() {
        if (!obsWs || obsWs.readyState !== WebSocket.OPEN) return;
        try {
            obsWs.send(JSON.stringify({
                type: 'state',
                left:            currentMatchScoreLeft,
                right:           currentMatchScoreRight,
                time:            formatTime(matchTimeInSeconds),
                running:         isTimerRunning,
                medical:         isMedicalBreak,
                penalties:       JSON.parse(JSON.stringify(penalties)),
                leftName:        leftNameInput ? leftNameInput.value.trim() : 'ROUGE',
                rightName:       rightNameInput ? rightNameInput.value.trim() : 'VERT',
                teamPenaltiesE:  teamPenaltiesE,
                relayTouches:          relayTouches,
                relayScoreLeft:        relayScoreLeft,
                relayScoreRight:       relayScoreRight,
                relayPauseTime:        relayPauseTimeRemaining,
                isTeamMode:            isTeamMode,
                touchesPerRelay:       getTeamValues().touchesPerRelay,
                cardsE:                settings.cardsE,
                profile:               settings.profile
            }));
        } catch(e) { console.warn('[OBS] Erreur envoi:', e); }
    }

    function updateOBSStatus(status) {
        const el = document.getElementById('obsStatus');
        if (!el) return;
        const map = {
            idle:          { text: '🎥 OBS Streaming', color: '#8b949e' },
            connected:     { text: `✅ OBS Arène ${obsArenaId}`, color: '#0cc346' },
            disconnected:  { text: '❌ OBS déconnecté', color: '#ff004c' },
            error:         { text: '⚠ Erreur OBS', color: '#ff004c' },
            'https-block': { text: '🔒 HTTPS — utilise http://', color: '#e4c700' },
        };
        const s = map[status] || map.idle;
        el.textContent = s.text;
        el.style.color = s.color;
    }

    // ========= PEER.JS — CAST TV =========
    let peer = null;
    let tvConnection = null;
    let sessionCode = null;

    function generateSessionCode() { return 'ASL-' + Math.floor(1000 + Math.random() * 9000); }

    // ---- Reconnexion automatique ----
    // Tablette : le code est mémorisé (localStorage) et réutilisé après un rechargement.
    // TV : le code est gardé dans l'adresse (#tv=ASL-XXXX) ; un rechargement relance l'affichage TV.
    // Les deux côtés se reconnectent seuls après une coupure (Wi-Fi perturbé, veille…).
    const CAST_CODE_KEY      = 'asl-cast-code';
    const CAST_CODE_TTL_MS   = 12 * 60 * 60 * 1000; // code tablette réutilisé pendant 12 h
    const CAST_PING_MS       = 2000;  // la tablette envoie un signe de vie toutes les 2 s
    const CAST_SILENCE_MS    = 7000;  // la TV relance la connexion après 7 s sans nouvelles
    const CAST_RETRY_MAX_MS  = 10000; // délai maximal entre deux tentatives
    let castRole = null;              // null | 'controller' | 'tv'
    let castRetryTimer = null;
    let castRetryDelay = 1000;
    let castPingTimer = null;
    let castWatchdogTimer = null;
    let tvCode = null;
    let tvLastDataAt = 0;
    let controllerLink = null;        // côté TV : liaison vers la tablette
    let codeRestoreAttempts = 0;

    function rememberCastCode(code) {
        try { localStorage.setItem(CAST_CODE_KEY, JSON.stringify({ code, savedAt: Date.now() })); } catch (e) {}
    }
    function readRememberedCastCode() {
        try {
            const v = JSON.parse(localStorage.getItem(CAST_CODE_KEY) || 'null');
            if (v && /^ASL-\d{4}$/.test(v.code) && Date.now() - v.savedAt < CAST_CODE_TTL_MS) return v.code;
        } catch (e) {}
        return null;
    }

    function scheduleCastRetry(fn) {
        clearTimeout(castRetryTimer);
        castRetryTimer = setTimeout(fn, castRetryDelay);
        castRetryDelay = Math.min(CAST_RETRY_MAX_MS, castRetryDelay * 2);
    }

    function destroyPeer() {
        if (peer) { try { peer.destroy(); } catch (e) {} }
        peer = null;
    }

    function stopCast() {
        castRole = null;
        clearTimeout(castRetryTimer); clearInterval(castPingTimer);
        tvConnection = null;
        destroyPeer();
        sessionCode = null;
        try { localStorage.removeItem(CAST_CODE_KEY); } catch (e) {}
        updateCastStatus('idle', '');
    }

    // code : code à réutiliser (reconnexion) ; sinon un nouveau code est tiré
    function initPeerAsController(code) {
        if (typeof Peer === 'undefined') { updateCastStatus('error', ''); return; }
        castRole = 'controller';
        clearTimeout(castRetryTimer);
        destroyPeer();
        const restoring = !!code;
        sessionCode = code || generateSessionCode();
        updateCastStatus('reconnecting', sessionCode);
        const thisPeer = new Peer(sessionCode, { debug: 0 });
        peer = thisPeer;

        thisPeer.on('open', () => {
            castRetryDelay = 1000; codeRestoreAttempts = 0;
            rememberCastCode(sessionCode);
            updateCastStatus(tvConnection && tvConnection.open ? 'connected' : 'waiting', sessionCode);
        });
        thisPeer.on('connection', (conn) => {
            // Une TV qui se reconnecte remplace l'ancienne liaison
            const old = tvConnection;
            tvConnection = conn;
            if (old && old !== conn) { try { old.close(); } catch (e) {} }
            conn.on('open', () => { updateCastStatus('connected', sessionCode); broadcastState(); });
            conn.on('close', () => { if (tvConnection === conn) { tvConnection = null; updateCastStatus('waiting', sessionCode); } });
            conn.on('error', () => { if (tvConnection === conn) { tvConnection = null; updateCastStatus('waiting', sessionCode); } });
        });
        // Perte du serveur de signalisation : la liaison TV existante peut continuer, on se réinscrit
        thisPeer.on('disconnected', () => {
            if (peer !== thisPeer || castRole !== 'controller' || thisPeer.destroyed) return;
            updateCastStatus('reconnecting', sessionCode);
            scheduleCastRetry(() => {
                if (peer !== thisPeer || castRole !== 'controller') return;
                if (thisPeer.destroyed) initPeerAsController(sessionCode);
                else { try { thisPeer.reconnect(); } catch (e) { initPeerAsController(sessionCode); } }
            });
        });
        thisPeer.on('error', (e) => {
            if (peer !== thisPeer || castRole !== 'controller') return;
            if (e.type === 'unavailable-id') {
                // Code encore réservé (ancienne session en cours de libération) ou pris par quelqu'un d'autre
                if (restoring && ++codeRestoreAttempts <= 10) {
                    updateCastStatus('reconnecting', sessionCode);
                    scheduleCastRetry(() => { if (castRole === 'controller') initPeerAsController(sessionCode); });
                } else {
                    codeRestoreAttempts = 0; castRetryDelay = 1000;
                    initPeerAsController(); // nouveau code
                }
                return;
            }
            if (e.type === 'peer-unavailable') return; // sans objet côté tablette
            // Réseau, serveur, WebRTC… : nouvel essai avec le même code
            updateCastStatus('reconnecting', sessionCode);
            scheduleCastRetry(() => { if (castRole === 'controller') initPeerAsController(sessionCode); });
        });

        // Signe de vie pour que la TV détecte une liaison morte
        clearInterval(castPingTimer);
        castPingTimer = setInterval(() => {
            if (tvConnection && tvConnection.open) { try { tvConnection.send({ type: 'ping' }); } catch (e) {} }
        }, CAST_PING_MS);
    }

    function initPeerAsTV(code) {
        castRole = 'tv';
        tvCode = code;
        isTVDisplay = true; // pas de bandeau de mise à jour sur l'affichage TV
        try { history.replaceState(null, '', '#tv=' + code); } catch (e) {}
        showTVMode();
        updateTVStatus('connecting');
        if (typeof Peer === 'undefined') { updateTVStatus('no-webrtc'); return; }
        connectTVToController();

        // Chien de garde : sans nouvelles de la tablette, on relance la connexion
        clearInterval(castWatchdogTimer);
        castWatchdogTimer = setInterval(() => {
            if (controllerLink && controllerLink.open && Date.now() - tvLastDataAt > CAST_SILENCE_MS) {
                const dead = controllerLink; controllerLink = null;
                try { dead.close(); } catch (e) {}
                retryTV('silence');
            }
        }, 1000);
    }

    function retryTV(reason) {
        if (castRole !== 'tv') return;
        updateTVStatus(reason === 'peer-unavailable' ? 'waiting-tablet' : 'reconnecting');
        scheduleCastRetry(connectTVToController);
    }

    function connectTVToController() {
        if (castRole !== 'tv') return;
        clearTimeout(castRetryTimer);
        // Réutilise le pair s'il est encore inscrit au serveur, sinon en crée un nouveau
        if (!peer || peer.destroyed || peer.disconnected) {
            destroyPeer();
            let thisPeer;
            try { thisPeer = new Peer({ debug: 0 }); } catch (e) { updateTVStatus('no-webrtc'); return; }
            peer = thisPeer;
            thisPeer.on('open', () => { if (peer === thisPeer) openTVLink(); });
            thisPeer.on('disconnected', () => {
                // La liaison directe peut survivre ; on ne relance que si elle est perdue
                if (peer === thisPeer && !(controllerLink && controllerLink.open)) retryTV('network');
            });
            thisPeer.on('error', (e) => {
                if (peer !== thisPeer) return;
                if (controllerLink && controllerLink.open) return; // liaison toujours active
                retryTV(e.type);
            });
        } else {
            openTVLink();
        }
    }

    function openTVLink() {
        if (castRole !== 'tv' || !peer) return;
        const conn = peer.connect(tvCode, { reliable: true });
        // Si la liaison ne s'ouvre pas, on retente
        const openTimeout = setTimeout(() => {
            if (!conn.open) { try { conn.close(); } catch (e) {} retryTV('timeout'); }
        }, 8000);
        conn.on('open', () => {
            clearTimeout(openTimeout);
            const old = controllerLink;
            controllerLink = conn;
            if (old && old !== conn) { try { old.close(); } catch (e) {} }
            tvLastDataAt = Date.now();
            castRetryDelay = 1000;
            updateTVStatus('connected');
        });
        conn.on('data', (data) => {
            if (controllerLink !== conn) return;
            tvLastDataAt = Date.now();
            if (data && data.type === 'state') renderTVState(data);
        });
        conn.on('close', () => {
            clearTimeout(openTimeout);
            if (controllerLink === conn) { controllerLink = null; retryTV('closed'); }
        });
        conn.on('error', () => {
            clearTimeout(openTimeout);
            if (controllerLink === conn) { controllerLink = null; retryTV('error'); }
        });
    }

    function broadcastState() {
        // PeerJS → TV cast (seulement si connecté)
        if (tvConnection && tvConnection.open) {
            try {
                tvConnection.send({
                    type: 'state',
                    left: currentMatchScoreLeft,
                    right: currentMatchScoreRight,
                    time: formatTime(matchTimeInSeconds),
                    running: isTimerRunning,
                    medical: isMedicalBreak,
                    penalties: JSON.parse(JSON.stringify(penalties)),
                    leftName: leftNameInput ? leftNameInput.value.trim() : 'ROUGE',
                    rightName: rightNameInput ? rightNameInput.value.trim() : 'VERT',
                    teamPenaltiesE: teamPenaltiesE,
                    relayTouches:          relayTouches,
                    relayScoreLeft:        relayScoreLeft,
                    relayScoreRight:       relayScoreRight,
                    relayPauseTime:        relayPauseTimeRemaining,
                    isTeamMode:            isTeamMode,
                    touchesPerRelay:       getTeamValues().touchesPerRelay,
                    cardsE:                settings.cardsE,
                    profile:               settings.profile
                });
            } catch(e) { console.warn('broadcast PeerJS error:', e); }
        }
        // WebSocket → serveur OBS (indépendant de PeerJS)
        broadcastStateToOBS();
    }

    function updateCastStatus(status, code) {
        const el = document.getElementById('castStatus');
        if (!el) return;
        const map = {
            idle: { text: '📺 CAST TV', bg: 'transparent', color: '#5af' },
            waiting: { text: `⏳ ${code}`, bg: '#e4a300', color: '#111' },
            connected: { text: `✅ ${code}`, bg: '#0cc346', color: '#0d1117' },
            reconnecting: { text: `🔄 ${code}`, bg: '#e4a300', color: '#111' },
            error: { text: '❌ Erreur PeerJS', bg: '#ff004c', color: '#fff' },
        };
        const s = map[status] || map.idle;
        el.textContent = s.text;
        el.style.background = s.bg;
        el.style.color = s.color;
        el.style.padding = status !== 'idle' ? '2px 8px' : '';
        el.style.borderRadius = '6px';
        // Code affiché dans la modale CAST seulement une fois réellement enregistré
        const codeEl = document.getElementById('castCodeDisplay');
        if (codeEl) {
            codeEl.style.display = status === 'idle' ? 'none' : 'block';
            codeEl.textContent = (status === 'waiting' || status === 'connected') ? code
                               : (status === 'error' ? '❌' : '⏳...');
        }
        const stopBtn = document.getElementById('castStopBtn');
        if (stopBtn) stopBtn.style.display = status === 'idle' ? 'none' : 'block';
    }

    function showTVMode() {
        document.body.innerHTML = `
        <style>
        *{margin:0;padding:0;box-sizing:border-box;}
        body{background:#0a0d12;font-family:'Segoe UI',Arial,sans-serif;height:100vh;overflow:hidden;display:flex;flex-direction:column;}

        /* ── Barre de statut ── */
        #tv-bar{
            background:#0d1117;
            border-bottom:1px solid #1a1a2e;
            padding:5px 16px;
            font-size:11px;color:#444;
            display:flex;justify-content:space-between;align-items:center;
            flex-shrink:0;
        }
        #tv-bar .tv-bar-logo { color:#4df5d9; font-weight:700; letter-spacing:2px; font-size:12px; }
        #tv-conn{font-size:11px;padding:3px 8px;border-radius:6px;}
        #tv-clock{color:#555; font-size:11px;}

        /* ── Layout principal 3 colonnes ── */
        #tv-main{
            flex:1;
            display:grid;
            grid-template-columns:1fr auto 1fr;
            min-height:0;
        }

        /* ── Côtés gauche et droit ── */
        .tv-side{
            display:flex;flex-direction:column;
            min-height:0;
            overflow:hidden;
        }

        /* Bandeau nom — fond coloré comme l'image de référence */
        .tv-name-bar{
            padding:clamp(8px,2vh,18px) 20px;
            text-align:center;
            font-size:clamp(1.4rem,4vw,3rem);
            font-weight:900;
            letter-spacing:3px;
            text-transform:uppercase;
            color:#fff;
            flex-shrink:0;
        }
        .tv-name-bar.red-bar  { background:linear-gradient(135deg,#cc0038,#ff004c); text-shadow:0 2px 8px rgba(0,0,0,0.5); }
        .tv-name-bar.green-bar{ background:linear-gradient(135deg,#0a8f32,#0cc346); text-shadow:0 2px 8px rgba(0,0,0,0.5); }

        /* Zone score */
        .tv-score-area{
            flex:1;
            display:flex;flex-direction:column;
            align-items:center;justify-content:center;
            padding:10px 20px;
        }

        /* Zone score : colonne total + relais */
        .tv-score-area{
            display:flex;
            flex-direction:column;
            align-items:center;
            gap:4px;
        }
        .tv-score{
            font-size:clamp(4rem,18vw,15rem);
            font-weight:900;
            line-height:1;
            font-variant-numeric:tabular-nums;
        }
        /* Score relais sous le total */
        .tv-score-relay{
            font-size:clamp(2rem,8vw,7rem);
            font-weight:900;
            font-variant-numeric:tabular-nums;
            opacity:0.80;
            display:none;
        }
        body.team-mode .tv-score-relay{display:block;}
        .tv-lc{color:#ff004c; text-shadow:0 0 60px rgba(255,0,76,.4);}
        .tv-rc{color:#0cc346; text-shadow:0 0 60px rgba(12,195,70,.4);}

        /* Cartons classiques */
        .tv-cards{display:flex;gap:6px;margin-top:14px;min-height:36px;align-items:center;justify-content:center;}
        .tv-card{width:clamp(20px,2.5vw,36px);height:clamp(28px,3.5vw,50px);border-radius:4px;border:1px solid rgba(255,255,255,0.15);}
        .tv-card-white {background:#f0f6fc;}
        .tv-card-yellow{background:#e4c700;}
        .tv-card-red   {background:#ff004c;}
        .tv-card-black {background:#111;border-color:#555;}

        /* Cartons E (mode équipe) */
        .tv-cards-e{
            display:flex;gap:10px;margin-top:8px;min-height:24px;
            align-items:center;justify-content:center;
        }
        .tv-card-e-badge{
            font-size:clamp(0.7rem,1.5vw,1.1rem);
            font-weight:700;
            padding:3px 10px;
            border-radius:20px;
            letter-spacing:1px;
        }
        .tv-card-e-white { color:#0d1117; background:#f0f6fc; }
        .tv-card-e-yellow{ color:#0d1117; background:#e4c700; }
        .tv-card-e-red   { color:#fff;    background:#ff004c; }

        /* ── Colonne centrale ── */
        #tv-center{
            display:flex;flex-direction:column;
            align-items:center;justify-content:center;
            gap:12px;
            padding:10px 16px;
            border-left:1px solid #1a1a2e;
            border-right:1px solid #1a1a2e;
            min-width:clamp(140px,18vw,260px);
            background:#0d1117;
        }

        .tv-center-label{
            font-size:clamp(0.5rem,1vw,0.75rem);
            color:#333;
            letter-spacing:3px;
            text-transform:uppercase;
        }

        #tv-chrono{
            font-size:clamp(2rem,7vw,6rem);
            font-weight:900;
            color:#c9d1d9;
            letter-spacing:3px;
            font-variant-numeric:tabular-nums;
            text-align:center;
            padding:12px 16px;
            background:#111;
            border:2px solid #1a1a2e;
            border-radius:10px;
            width:100%;
            transition:color .3s,border-color .3s,box-shadow .3s;
        }
        #tv-chrono.running{
            border-color:#4df5d9;
            color:#4df5d9;
            box-shadow:0 0 20px rgba(77,245,217,0.2);
        }
        #tv-chrono.medical{
            border-color:#ff004c;
            color:#ff004c;
            animation:tvblink 1s infinite;
        }
        @keyframes tvblink{0%,100%{opacity:1}50%{opacity:0.4}}

        #tv-vs{
            font-size:clamp(0.7rem,1.5vw,1.2rem);
            color:#222;
            letter-spacing:6px;
            font-weight:700;
        }

        /* Touches relais (mode équipe) */
        #tv-relay{
            font-size:clamp(2rem,7vw,6rem);
            font-weight:900;
            color:#e4c700;
            letter-spacing:3px;
            text-align:center;
            font-variant-numeric:tabular-nums;
            text-shadow:0 0 20px rgba(228,199,0,0.5);
            display:none;
        }
        #tv-relay.active{display:block;}

        /* Chrono de réflexion entre relais */
        #tv-relay-pause{
            font-size:clamp(1.5rem,5vw,4rem);
            font-weight:900;
            color:#ff004c;
            letter-spacing:3px;
            text-align:center;
            font-variant-numeric:tabular-nums;
            text-shadow:0 0 20px rgba(255,0,76,0.5);
            padding:6px 16px;
            border:2px solid rgba(255,0,76,0.4);
            border-radius:10px;
            background:rgba(255,0,76,0.08);
            display:none;
        }
        #tv-relay-pause.active{display:block;}
        #tv-relay-pause-label{
            font-size:clamp(0.6rem,1vw,0.85rem);
            color:#ff004c;
            letter-spacing:3px;
            text-transform:uppercase;
            opacity:0.7;
            display:none;
        }
        #tv-relay-pause-label.active{display:block;}

        </style>

        <div id="tv-bar">
            <span class="tv-bar-logo">ASL-FFE</span>
            <span id="tv-conn">⏳ En attente...</span>
            <span id="tv-clock"></span>
        </div>

        <div id="tv-main">

            <!-- Côté ROUGE -->
            <div class="tv-side">
                <div class="tv-name-bar red-bar" id="tv-left-name">ROUGE</div>
                <div class="tv-score-area">
                    <div class="tv-score-area">
                        <div class="tv-score tv-lc" id="tv-left">0</div>
                        <div class="tv-score-relay tv-lc" id="tv-relay-score-left">00</div>
                    </div>
                    <div class="tv-cards" id="tv-cards-left"></div>
                    <div class="tv-cards-e" id="tv-cards-e-left"></div>
                </div>
            </div>

            <!-- Centre : chrono -->
            <div id="tv-center">
                <div class="tv-center-label">TEMPS</div>
                <div id="tv-chrono">03:00</div>
                <div id="tv-vs">VS</div>
                <div id="tv-relay"> 0</div>
                <div id="tv-relay-pause-label">⏱ Réflexion</div>
                <div id="tv-relay-pause">01:00</div>
            </div>

            <!-- Côté VERT -->
            <div class="tv-side">
                <div class="tv-name-bar green-bar" id="tv-right-name">VERT</div>
                <div class="tv-score-area">
                    <div class="tv-score-area">
                        <div class="tv-score tv-rc" id="tv-right">0</div>
                        <div class="tv-score-relay tv-rc" id="tv-relay-score-right">00</div>
                    </div>
                    <div class="tv-cards" id="tv-cards-right"></div>
                    <div class="tv-cards-e" id="tv-cards-e-right"></div>
                </div>
            </div>

        </div>`;

        setInterval(() => { const el = document.getElementById('tv-clock'); if (el) el.textContent = new Date().toLocaleTimeString('fr-FR'); }, 1000);
    }

    function updateTVStatus(status) {
        const el = document.getElementById('tv-conn');
        if (!el) return;
        const map = {
            connecting: { text: '⏳ Connexion en cours…', color: '#e4a300' },
            connected: { text: '✅ Connecté', color: '#0cc346' },
            disconnected: { text: '❌ Déconnecté', color: '#ff004c' },
            error: { text: '⚠️ Erreur PeerJS', color: '#ff004c' },
            timeout: { text: '⏱ Timeout WebRTC', color: '#ff004c' },
            'no-webrtc': { text: '🚫 WebRTC non supporté', color: '#ff004c' },
            'peer-unavailable': { text: '❓ Code introuvable', color: '#e4a300' },
            'peer-timeout': { text: '⏱ Tablette ne répond pas', color: '#e4a300' },
            'network-error': { text: '🌐 Erreur réseau', color: '#e4a300' },
            reconnecting: { text: '🔄 Reconnexion…', color: '#e4a300' },
            'waiting-tablet': { text: '🔄 En attente de la tablette…', color: '#e4a300' },
        };
        if(map[status]) { el.innerHTML = map[status].text; el.style.color = map[status].color; }
    }

function renderTVState(data) {
    const set = (id, v) => { const e=document.getElementById(id); if(e) e.textContent=v; };
    const pad = n => String(Math.max(0, n || 0)).padStart(2, '0');

    // Scores et noms
    set('tv-left',       data.left);
    set('tv-right',      data.right);
    set('tv-chrono',     data.time);
    set('tv-left-name',  data.leftName  || 'ROUGE');
    set('tv-right-name', data.rightName || 'VERT');

    // Chrono état visuel
    const ch = document.getElementById('tv-chrono');
    if (ch) ch.className = data.medical ? 'medical' : (data.running ? 'running' : '');

    // Double compteur relais (empilé sous le score total)
    const rsl = document.getElementById('tv-relay-score-left');
    const rsr = document.getElementById('tv-relay-score-right');
    if (rsl) rsl.textContent = pad(data.relayScoreLeft  || 0);
    if (rsr) rsr.textContent = pad(data.relayScoreRight || 0);

    // team-mode sur body → affiche/masque les scores relais
    if (data.isTeamMode) document.body.classList.add('team-mode');
    else                  document.body.classList.remove('team-mode');

    // Cartons classiques
    renderTVCards('tv-cards-left',  data.penalties.left);
    renderTVCards('tv-cards-right', data.penalties.right);

    // Cartons E
    renderTVCardsE('tv-cards-e-left',  data.teamPenaltiesE ? data.teamPenaltiesE.left  : null, data.cardsE);
    renderTVCardsE('tv-cards-e-right', data.teamPenaltiesE ? data.teamPenaltiesE.right : null, data.cardsE);

    // Compteur touches — grand et jaune
    const relayEl = document.getElementById('tv-relay');
    if (relayEl) {
        if (data.isTeamMode && data.relayTouches !== undefined) {
            const rem = Math.max(0, (data.touchesPerRelay || 5) - data.relayTouches);
            relayEl.textContent = ` ${rem}`;
            relayEl.classList.add('active');
        } else {
            relayEl.classList.remove('active');
        }
    }

    // Chrono de réflexion entre relais
    const pauseEl      = document.getElementById('tv-relay-pause');
    const pauseLabelEl = document.getElementById('tv-relay-pause-label');
    if (pauseEl && pauseLabelEl) {
        if (data.relayPauseTime && data.relayPauseTime > 0) {
            pauseEl.textContent = formatTVTime(data.relayPauseTime);
            pauseEl.classList.add('active');
            pauseLabelEl.classList.add('active');
        } else {
            pauseEl.classList.remove('active');
            pauseLabelEl.classList.remove('active');
        }
    }
}

function formatTVTime(s) {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return String(m).padStart(2,'0') + ':' + String(sec).padStart(2,'0');
}

function renderTVCardsE(containerId, p, cardsE) {
    const el = document.getElementById(containerId);
    if (!el || !p) { if (el) el.innerHTML = ''; return; }
    let white = p.white || 0, yellow = p.yellow || 0, red = p.red || 0;
    if (cardsE !== 'all') {
        // « Blanc E uniquement » : on n'affiche pas les cartons Jaune E / Rouge E donnés directement.
        // Le jaune issu de l'escalade du Blanc E (2e Blanc E = +3 pts) reste affiché.
        if (p.group1 !== undefined) yellow = Math.max(0, (p.group1 || 0) - 1);
        red = 0;
    }
    let html = '';
    if (white  > 0) html += `<span class="tv-card-e-badge tv-card-e-white">Blanc E ×${white}</span>`;
    if (yellow > 0) html += `<span class="tv-card-e-badge tv-card-e-yellow">Jaune E ×${yellow}</span>`;
    if (red    > 0) html += `<span class="tv-card-e-badge tv-card-e-red">Rouge E ×${red}</span>`;
    el.innerHTML = html;
}

    function renderTVCards(containerId, p) {
        const el = document.getElementById(containerId);
        if (!el) return;
        const cards = [];
        if (p.group1 >= 1) cards.push('white');
        for (let i = 1; i < p.group1; i++) cards.push('yellow');
        if (p.group2 >= 1) cards.push('yellow');
        for (let i = 1; i < p.group2; i++) cards.push('red');
        if (p.group3 >= 1) cards.push('red');
        if (p.group3 >= 2) cards.push('black');
        if (p.group4 >= 1) cards.push('black');
        el.innerHTML = cards.map(c => `<div class="tv-card tv-card-${c}"></div>`).join('');
    }

    function showCastModal() {
        let modal = document.getElementById('castModal');
        if (modal) { modal.style.display = 'flex'; return; }
        modal = document.createElement('div');
        modal.id = 'castModal';
        modal.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.88);display:flex;justify-content:center;align-items:center;z-index:3000;';
        modal.innerHTML = `
        <div style="background:#161b22;border:2px solid #30363d;border-radius:16px;padding:2em;max-width:420px;width:90%;color:#c9d1d9;text-align:center;">
            <h2 style="margin:0 0 0.8em;">📺 CAST TV</h2>
            <!-- TABLETTE (arbitre) : génère le code et devient contrôleur -->
            <p style="color:#8b949e;font-size:12px;margin-bottom:8px;text-align:left;">
                📱 <strong style="color:#c9d1d9;">Tablette arbitre</strong> — génère le code, puis saisis-le sur la TV :
            </p>
            <button id="castStartBtn" style="background:#0cc346;color:#0d1117;border:none;
                    border-radius:8px;padding:12px;font-size:16px;font-weight:bold;
                    cursor:pointer;width:100%;">
                📡 Activer le mode CONTRÔLEUR
            </button>
            <div id="castCodeDisplay" style="display:none;margin-top:10px;font-size:2.2em;
                    font-weight:bold;letter-spacing:8px;color:#e4c700;padding:12px;
                    background:#0d1117;border-radius:8px;border:1px solid #30363d;text-align:center;"></div>
            <button id="castStopBtn" style="display:none;margin-top:8px;background:transparent;color:#8b949e;
                    border:1px solid #30363d;border-radius:8px;padding:8px;font-size:13px;cursor:pointer;width:100%;">
                ⏹ Arrêter le cast
            </button>
            <hr style="border-color:#30363d;margin:1.2em 0;">
            <!-- TV (grand écran) : saisit le code de la tablette et passe en affichage -->
            <p style="color:#8b949e;font-size:12px;margin-bottom:8px;text-align:left;">
                📺 <strong style="color:#c9d1d9;">Grand écran / TV</strong> — entre le code affiché sur la tablette :
            </p>
            <input id="castCodeInput" type="text" placeholder="ASL-XXXX"
                style="width:100%;background:#0d1117;border:2px solid #30363d;border-radius:8px;
                       padding:12px;color:#c9d1d9;font-size:22px;text-align:center;
                       font-weight:bold;text-transform:uppercase;letter-spacing:6px;
                       margin-bottom:8px;">
            <button id="castConnectBtn" style="background:#1a3a5c;color:#5af;border:1px solid #1a5490;
                    border-radius:8px;padding:10px 20px;font-size:14px;font-weight:bold;
                    cursor:pointer;width:100%;">
                📺 Passer en mode affichage TV
            </button>
            <hr style="border-color:#30363d;margin:1.5em 0;">
            <div style="margin-bottom:10px;font-size:0.85rem;color:#8b949e;letter-spacing:1px;">🎥 OBS STREAMING</div>
            <div style="display:flex;gap:6px;margin-bottom:8px;">
                <input id="obsIpInput" type="text" placeholder="IP du PC OBS (ex: 192.168.1.10)"
                    style="flex:1;background:#0d1117;border:1px solid #30363d;border-radius:8px;padding:8px 10px;color:#c9d1d9;font-size:13px;"
                    value="${localStorage.getItem('obsIp') || ''}">
                <input id="obsArenaSelect" type="number" min="1" max="20"
                    value="${parseInt(localStorage.getItem('obsArena'))||1}"
                    style="background:#0d1117;border:1px solid #30363d;border-radius:8px;padding:8px;color:#c9d1d9;font-size:13px;width:70px;text-align:center;"
                    title="Numéro d'arène (1 à 20)">
            </div>
            <button id="obsConnectBtn"
                style="background:#7b2fff;color:#fff;border:none;border-radius:8px;padding:10px;font-size:13px;font-weight:bold;cursor:pointer;width:100%;margin-bottom:6px;">
                Connecter au serveur OBS
            </button>
            <div id="obsStatus" style="font-size:0.78rem;color:#8b949e;text-align:center;min-height:18px;">🎥 OBS Streaming</div>
            <button id="castCloseBtn" style="margin-top:1.5em;background:transparent;border:1px solid #30363d;color:#8b949e;border-radius:8px;padding:8px 20px;cursor:pointer;">Fermer</button>
        </div>`;
        document.body.appendChild(modal);
        if (castRole === 'controller' && sessionCode) {
            updateCastStatus(peer && peer.open ? (tvConnection && tvConnection.open ? 'connected' : 'waiting') : 'reconnecting', sessionCode);
        }

        // ── castStartBtn : sur la TABLETTE → génère le code, devient contrôleur ──
        document.getElementById('castStartBtn').addEventListener('click', () => {
            // Déjà contrôleur : on garde le même code (les TV restent connectées)
            if (castRole === 'controller' && sessionCode) { updateCastStatus(tvConnection && tvConnection.open ? 'connected' : 'waiting', sessionCode); return; }
            stopCast();
            initPeerAsController(); // tablette = contrôleur, génère le code
        });
        document.getElementById('castStopBtn').addEventListener('click', () => {
            stopCast();
        });

        // ── castConnectBtn : sur la TV → saisit le code et passe en mode affichage ──
        document.getElementById('castConnectBtn').addEventListener('click', () => {
            const code = document.getElementById('castCodeInput').value.trim().toUpperCase();
            if (!code.match(/^ASL-\d{4}$/)) { alert('Code invalide. Format : ASL-XXXX'); return; }
            modal.style.display = 'none';
            stopCast();
            requestWakeLock(); // L'écran TV ne doit pas se mettre en veille
            initPeerAsTV(code); // TV = récepteur, se connecte au contrôleur (tablette)
        });

        document.getElementById('castCloseBtn').addEventListener('click', () => modal.style.display = 'none');

        document.getElementById('obsConnectBtn').addEventListener('click', () => {
            const ip    = document.getElementById('obsIpInput').value.trim();
            const arena = parseInt(document.getElementById('obsArenaSelect').value);
            if (!ip) { alert('Entre l\'IP du PC OBS.'); return; }
            localStorage.setItem('obsIp',    ip);
            localStorage.setItem('obsArena', arena);
            updateOBSStatus('idle');
            connectOBS(ip, arena);
        });
    }

    // ========= UTILITAIRES =========

    // Affiche le score : en mode équipe → "TOTAL — RR", sinon juste le total
    function updateScoreDisplays() {
        if (isTeamMode) {
            const pad = n => String(n).padStart(2, '0');
            leftScoreDisplay.innerHTML  = `${currentMatchScoreLeft}<span class="relay-score-badge">${pad(relayScoreLeft)}</span>`;
            rightScoreDisplay.innerHTML = `${currentMatchScoreRight}<span class="relay-score-badge">${pad(relayScoreRight)}</span>`;
        } else {
            leftScoreDisplay.textContent  = currentMatchScoreLeft;
            rightScoreDisplay.textContent = currentMatchScoreRight;
        }
    }

    function formatTime(s) { return `${Math.floor(s/60).toString().padStart(2,'0')}:${(s%60).toString().padStart(2,'0')}`; }

    window.adjustScore = function(player, points) { // Rendue globale pour oncontextmenu
        saveStateToHistory();
        applyScore(player, points);
        logEvent('point', { side: player, beneficiary: player, points, correction: true, detail: 'Correction manuelle du score' });
        broadcastState();
    }

    function saveStateToHistory() {
        if (scoreHistory.length >= MAX_HISTORY_SIZE) scoreHistory.shift();
        scoreHistory.push({ 
            left: currentMatchScoreLeft, 
            right: currentMatchScoreRight, 
            penalties: JSON.parse(JSON.stringify(penalties)),
            touches: relayTouches, // Sauvegarde des touches
            relayScoreLeft:  relayScoreLeft,  // Scores du relais en cours (mode équipe)
            relayScoreRight: relayScoreRight,
            teamPenaltiesE: JSON.parse(JSON.stringify(teamPenaltiesE)), // Sauvegarde carton E
            logLength: matchLog.length // Position du journal : l'annulation marque la suite comme annulée
        });
    }

    function updateCardDisplay() {
        ['left','right'].forEach(player => {
            const p = penalties[player]; let w=0,y=0,r=0,b=0;
            if (p.group1>=1) w=1;
            if (p.group1>=2) y+=p.group1-1;
            if (p.group2>=1) y+=1;
            if (p.group2>=2) r+=p.group2-1;
            if (p.group3>=1) r+=1;
            if (p.group3>=2) b+=1;
            if (p.group4>=1) b+=1;
            [['white',w],['yellow',y],['red',r],['black',b]].forEach(([c,n]) => {
                const el = document.getElementById(`${player}_card_${c}`);
                if (!el) return; el.textContent = n; el.style.opacity = n > 0 ? '1' : '0.2';
            });
        });
    }

    function applyScore(player, points) {
        if (player === 'left') {
            currentMatchScoreLeft = Math.max(0, currentMatchScoreLeft + points);
            if (isTeamMode && points > 0) relayScoreLeft = Math.max(0, relayScoreLeft + points);
        } else {
            currentMatchScoreRight = Math.max(0, currentMatchScoreRight + points);
            if (isTeamMode && points > 0) relayScoreRight = Math.max(0, relayScoreRight + points);
        }
        updateScoreDisplays();
    }

   function undoLastAction() {
    // Salve en cours de saisie : « Annuler » retire la dernière cible de la séquence
    if (salvoArmed && salvoBuffer.length) { salvoBuffer.pop(); refreshSalvoUI(); return; }
    if (scoreHistory.length === 0) return;
    const prev = scoreHistory.pop();
    
    currentMatchScoreLeft = prev.left; 
    currentMatchScoreRight = prev.right;
    
    // Restauration propre en modifiant les propriétés (Garde la référence intacte)
    ['left', 'right'].forEach(p => {
        penalties[p].group1 = prev.penalties[p].group1 || 0;
        penalties[p].group2 = prev.penalties[p].group2 || 0;
        penalties[p].group3 = prev.penalties[p].group3 || 0;
        penalties[p].group4 = prev.penalties[p].group4 || 0;

        if (prev.teamPenaltiesE && prev.teamPenaltiesE[p]) {
            teamPenaltiesE[p].group1 = prev.teamPenaltiesE[p].group1 || 0;
            teamPenaltiesE[p].group2 = prev.teamPenaltiesE[p].group2 || 0;
            teamPenaltiesE[p].group3 = prev.teamPenaltiesE[p].group3 || 0; 
            teamPenaltiesE[p].white = prev.teamPenaltiesE[p].white || 0;
            teamPenaltiesE[p].yellow = prev.teamPenaltiesE[p].yellow || 0;
            teamPenaltiesE[p].red = prev.teamPenaltiesE[p].red || 0; 
        } else {
            teamPenaltiesE[p].group1 = 0; 
            teamPenaltiesE[p].group2 = 0; 
            teamPenaltiesE[p].group3 = 0; 
            teamPenaltiesE[p].white = 0; 
            teamPenaltiesE[p].yellow = 0; 
            teamPenaltiesE[p].red = 0; 
        }
    });
    
    relayTouches = prev.touches || 0;
    relayScoreLeft  = prev.relayScoreLeft  || 0;
    relayScoreRight = prev.relayScoreRight || 0;

    // Journal : les entrées enregistrées depuis cet état sont marquées annulées
    const cancelled = [];
    for (let i = (prev.logLength !== undefined ? prev.logLength : matchLog.length); i < matchLog.length; i++) {
        const e = matchLog[i];
        if (e.undoable && !e.cancelled) { e.cancelled = true; cancelled.push(e.id); }
    }
    logEvent('annulation', { undoable: false, cancelledIds: cancelled,
        detail: cancelled.length ? `Annule l'événement n°${cancelled.join(', ')}` : 'Annulation' });
    
    // Mise à jour de l'UI
    updateScoreDisplays();
    updateCardDisplay(); 
    updateRelayUI(); 
    updateTeamCardEDisplay(); 
    broadcastState();
}

    function setMatchTime(seconds) {
        clearInterval(timerId); isTimerRunning = false; matchTimeInSeconds = seconds;
        matchChronoDisplay.textContent = formatTime(seconds);
        startStopButton.textContent = 'START'; startStopButton.style.backgroundColor = 'green';
        broadcastState();
    }

    function startStopTimer() {
        if (isTimerRunning) { clearInterval(timerId); startStopButton.textContent = 'START'; startStopButton.style.backgroundColor = 'green'; isTimerRunning = false; resetBtn.style.display = 'block'; } 
        else { if (matchTimeInSeconds <= 0) return; if (!matchStartedAt) matchStartedAt = new Date(); timerId = setInterval(updateTimer, 1000); startStopButton.textContent = 'PAUSE'; startStopButton.style.backgroundColor = 'red'; isTimerRunning = true; resetBtn.style.display = 'none'; }
        broadcastState();
    }

    function updateTimer() {
        if (matchTimeInSeconds > 0) { 
            matchTimeInSeconds--; 
            matchRunSeconds++;
            matchChronoDisplay.textContent = formatTime(matchTimeInSeconds); 
            broadcastState(); 
        } else { 
            clearInterval(timerId); 
            isTimerRunning = false; 
            matchChronoDisplay.textContent = '00:00'; 
            signalEvent('timeEnd');
            logEvent('fin_temps', { undoable: false, detail: 'Fin du temps' });
            
            if (isTeamMode) {
                triggerRelayPause(); // Fin du temps = Fin du relais 
            } else {
                startStopButton.textContent = 'FIN DU MATCH'; 
                startStopButton.style.backgroundColor = 'gray'; 
                resetBtn.style.display = 'block'; 
            }
            broadcastState(); 
        }
    }

    // ========= GAMIFICATION : RESET MODAL & PARTAGE =========
    function showResetModal() {
        document.getElementById('mcLeftName').textContent = leftNameInput.value.trim() || 'ROUGE';
        document.getElementById('mcRightName').textContent = rightNameInput.value.trim() || 'VERT';
        document.getElementById('mcLeftScore').textContent = currentMatchScoreLeft;
        document.getElementById('mcRightScore').textContent = currentMatchScoreRight;
        resetModal.classList.remove('hidden');
    }

    function performReset() {
        clearInterval(timerId); clearInterval(medicalTimerId);
        isTimerRunning = false; isMedicalBreak = false;
        currentMatchScoreLeft = 0; currentMatchScoreRight = 0; matchTimeInSeconds = 180;

        // Journal du match vidé
        matchLog.length = 0; logSeq = 0;
        matchRunSeconds = 0; matchStartedAt = null; relayIndex = 1;
        salvoArmed = null; salvoBuffer.length = 0; refreshSalvoUI();
        
        // Reset propre des sanctions
        ['left', 'right'].forEach(p => {
            penalties[p].group1 = 0;
            penalties[p].group2 = 0;
            penalties[p].group3 = 0;
            penalties[p].group4 = 0;
            
            teamPenaltiesE[p].group1 = 0;
            teamPenaltiesE[p].group2 = 0;
            teamPenaltiesE[p].group3 = 0;
            teamPenaltiesE[p].white = 0;
            teamPenaltiesE[p].yellow = 0;
            teamPenaltiesE[p].red = 0; 

            relayTouches   = 0;
            relayScoreLeft  = 0;
            relayScoreRight = 0;
            if (teamTouchesCount) teamTouchesCount.textContent = '0';
        });
        
        relayScoreLeft  = 0;
        relayScoreRight = 0;
        scoreHistory.length = 0;
        updateScoreDisplays();
        matchChronoDisplay.textContent = '03:00';
        startStopButton.textContent = 'START'; startStopButton.style.backgroundColor = 'green';
        resetBtn.style.display = 'none'; medicalOverlay.classList.add('hidden');
        resetModal.classList.add('hidden');
        
        // Rafraîchissement des visuels
        updateCardDisplay(); 
        updateTeamCardEDisplay();
        broadcastState();
    }



    yesResetBtn.addEventListener('click', performReset);
    noResetBtn.addEventListener('click', () => resetModal.classList.add('hidden'));

    shareCardBtn.addEventListener('click', async () => {
        const originalText = shareCardBtn.innerHTML;
        shareCardBtn.innerHTML = "⏳ Génération..."; shareCardBtn.disabled = true;
        const card = document.getElementById('matchCard');
        try {
            const canvas = await html2canvas(card, { backgroundColor: '#050505', scale: 2 });
            canvas.toBlob(async (blob) => {
                const file = new File([blob], `Resultat_ASL.png`, { type: 'image/png' });
                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    try { await navigator.share({ title: 'Résultat ASL', text: 'Résultat du match !', files: [file] }); } 
                    catch (err) { console.log("Partage annulé"); }
                } else {
                    const link = document.createElement('a');
                    link.download = `Match_${document.getElementById('mcLeftName').textContent}_VS_${document.getElementById('mcRightName').textContent}.png`;
                    link.href = canvas.toDataURL('image/png'); link.click();
                }
                shareCardBtn.innerHTML = originalText; shareCardBtn.disabled = false;
            });
        } catch (err) { console.error(err); alert("Erreur d'image"); shareCardBtn.innerHTML = originalText; shareCardBtn.disabled = false; }
    });




// ========= MODE ÉQUIPE =========
    const teamTouchesDisplay = document.getElementById('teamTouchesDisplay');
    const teamTouchesCount = document.getElementById('teamTouchesCount');
    const relayOverlay = document.getElementById('relayOverlay');
    const relayTimerDisplay = document.getElementById('relayTimer');
    const nextRelayBtn = document.getElementById('nextRelayBtn');


    // Applique l'interface du mode Duel / Équipe (le mode se choisit dans ⚙ Paramètres)
    function applyCombatModeUI(team) {
        isTeamMode = team;
        document.body.classList.toggle('team-mode', isTeamMode);
        relayScoreLeft = 0; relayScoreRight = 0;
        updateScoreDisplays();
        
        // Sélectionne tous les éléments de l'interface Équipe
        const teamElements = document.querySelectorAll('.team-E-ui');
        
        if(isTeamMode) {
            teamTouchesDisplay.classList.remove('hidden');
            teamElements.forEach(el => el.classList.remove('hidden'));
            relayTouches = 0;
            updateRelayUI();
            updateTeamCardEDisplay();
        } else {
            teamTouchesDisplay.classList.add('hidden');
            teamElements.forEach(el => el.classList.add('hidden'));
        }
    }

    function updateRelayUI() {
        if(teamTouchesCount) teamTouchesCount.textContent = relayTouches;
    }

    // Fonction centralisée pour marquer un point et compter la touche
    function handlePointScored(player, points) {
        saveStateToHistory();
        applyScore(player, points);
        
        if (isTeamMode) {
            relayTouches++;
            updateRelayUI();
        }
        logEvent('point', { side: player, beneficiary: player, points, target: points,
            detail: `Touche cible ${TARGET_LETTERS[points] || ''} +${points}`.replace('  ', ' ') });
        if (isTeamMode) {
            // Le relais s'arrête au nombre de touches du profil (5 par défaut)
            if (relayTouches >= getTeamValues().touchesPerRelay) {
                signalEvent('relayEnd');
                setTimeout(triggerRelayPause, 200); // Léger délai pour voir le score monter
            }
        }
        broadcastState();
    }

    function triggerRelayPause() {
        logEvent('fin_relais', { undoable: false,
            detail: `Fin du relais ${relayIndex} (${relayTouches} touche${relayTouches > 1 ? 's' : ''})` });
        // Met le chrono principal en pause
        if (isTimerRunning) { clearInterval(timerId); isTimerRunning = false; startStopButton.textContent = 'START'; startStopButton.style.backgroundColor = 'green'; }
        
        relayOverlay.classList.remove('hidden');

        // Affiche les scores dans la popup relais
        const relayScoreInfoEl = document.getElementById('relayScoreInfo');
        if (relayScoreInfoEl) {
            const pad = n => String(n).padStart(2, '0');
            const leftName  = leftNameInput  ? (leftNameInput.value.trim()  || 'ROUGE') : 'ROUGE';
            const rightName = rightNameInput ? (rightNameInput.value.trim() || 'VERT')  : 'VERT';
            relayScoreInfoEl.innerHTML = `
                <div style="display:flex;gap:12px;justify-content:center;margin-bottom:16px;">
                    <div style="flex:1;background:rgba(255,0,76,0.12);border:1px solid rgba(255,0,76,0.4);border-radius:10px;padding:10px;">
                        <div style="font-size:11px;color:#ff004c;letter-spacing:2px;text-transform:uppercase;margin-bottom:4px;">${leftName}</div>
                        <div style="font-size:2rem;font-weight:900;color:#fff;">${currentMatchScoreLeft} <span style="font-size:1rem;color:#ff004c;">— ${pad(relayScoreLeft)}</span></div>
                        <div style="font-size:10px;color:#555;margin-top:2px;">total — relais</div>
                    </div>
                    <div style="flex:1;background:rgba(12,195,70,0.12);border:1px solid rgba(12,195,70,0.4);border-radius:10px;padding:10px;">
                        <div style="font-size:11px;color:#0cc346;letter-spacing:2px;text-transform:uppercase;margin-bottom:4px;">${rightName}</div>
                        <div style="font-size:2rem;font-weight:900;color:#fff;">${currentMatchScoreRight} <span style="font-size:1rem;color:#0cc346;">— ${pad(relayScoreRight)}</span></div>
                        <div style="font-size:10px;color:#555;margin-top:2px;">total — relais</div>
                    </div>
                </div>`;
        }

        let t = getTeamValues().pauseSeconds;
        relayTimerDisplay.textContent = formatTime(t);

        // Chrono ne démarre PAS automatiquement — l'arbitre clique sur "Démarrer"
        const startChronoBtn = document.getElementById('startRelayChronoBtn');
        if (startChronoBtn) {
            startChronoBtn.style.display = 'block';
            startChronoBtn.onclick = () => {
                startChronoBtn.style.display = 'none';
                relayPauseTimeRemaining = t;
                logEvent('pause', { undoable: false, detail: `Pause de réflexion (${formatTime(t)})` });
                relayPauseTimerId = setInterval(() => {
                    t--;
                    relayPauseTimeRemaining = t;
                    relayTimerDisplay.textContent = formatTime(t);
                    broadcastState(); // envoie le chrono de réflexion au cast TV
                    if (t <= 0) {
                        relayPauseTimeRemaining = 0;
                        broadcastState();
                        clearInterval(relayPauseTimerId);
                        signalEvent('pauseEnd');
                        logEvent('pause', { undoable: false, detail: 'Fin de la pause de réflexion' });
                    }
                }, 1000);
            };
        }
    }

    nextRelayBtn.addEventListener('click', () => {
        clearInterval(relayPauseTimerId);
        relayPauseTimeRemaining = 0;
        relayOverlay.classList.add('hidden');
        relayIndex++;
        relayTouches    = 0;
        relayScoreLeft  = 0;
        relayScoreRight = 0;
        updateRelayUI();
        updateScoreDisplays();
        
        // IMPORTANT : Remise à zéro propre pour le nouveau relais
        ['left', 'right'].forEach(p => {
            penalties[p].group1 = 0;
            penalties[p].group2 = 0;
            penalties[p].group3 = 0;
            penalties[p].group4 = 0;
        });
        
        updateCardDisplay(); 
        setMatchTime(180); 
    });


// Gestion des clics sur les boutons Carton E
    document.querySelectorAll('.team-E-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const player = btn.dataset.player;
            const type = btn.dataset.type;
            applyTeamCardE(player, type);
        });
    });

function applyTeamCardE(player, type) {
        saveStateToHistory();
        
        // Convertir le type cliqué ('white' ou 'yellow') en numéro de groupe
        let group = (type === 'white') ? 1 : (type === 'yellow' ? 2 : 3);
        // Si plus tard vous ajoutez data-type="red" dans le HTML, changez la ligne ci-dessus par :
        // let group = (type === 'white') ? 1 : (type === 'yellow' ? 2 : 3);
        
        teamPenaltiesE[player]['group'+group]++; 
        const lvl = teamPenaltiesE[player]['group'+group];
        const opponent = player === 'left' ? 'right' : 'left';
        
        let points = 0;
        const cardE = group === 1 ? (lvl === 1 ? 'white' : 'yellow') : (group === 2 ? (lvl === 1 ? 'yellow' : 'red') : 'red');

        switch(group) {
            case 1: // Bouton Blanc E = 1er groupe (1er = Blanc [0pt], suivants = Jaune [+3pts])
                points = (lvl === 1) ? 0 : 3;
                break;
            case 2: // Bouton Jaune E = 2ème groupe (1er = Jaune [+3pts], suivants = Rouge [+5pts])
                points = (lvl === 1) ? 3 : 5;
                break;
            
            case 3: // Bouton Rouge E = 3ème groupe (Rouge direct)
                points = 5;
                break;
            
        }

        if (points > 0) applyScore(opponent, points);
        logEvent('carton_E', { side: player, beneficiary: opponent, points, card: cardE, group,
            detail: `Carton ${CARD_LABELS[cardE]} E${points ? ` (+${points} adversaire)` : ''}` });
        
        updateTeamCardEDisplay();
        signalEvent('card');
        broadcastState();
    }

function updateTeamCardEDisplay() {
        ['left', 'right'].forEach(player => {
            const p = teamPenaltiesE[player];
            let w = 0, y = 0, r = 0;

            // Logique des groupes E
            if (p.group1 >= 1) w = 1;
            if (p.group1 >= 2) y += p.group1 - 1;
            if (p.group2 >= 1) y += 1;
            if (p.group2 >= 2) r += p.group2 - 1;
            if (p.group3 >= 1) r += 1;

            // Sauvegarde pour broadcastState
            p.white = w; p.yellow = y; p.red = r;

            // Compteur blanc E — visible seulement si > 0
            const elW = document.getElementById(`${player}_card_E_white`);
            if (elW) {
                elW.textContent = w;
                w > 0 ? elW.classList.remove('hidden') : elW.classList.add('hidden');
            }
            // Compteur jaune E — visible seulement si > 0
            const elY = document.getElementById(`${player}_card_E_yellow`);
            if (elY) {
                elY.textContent = y;
                y > 0 ? elY.classList.remove('hidden') : elY.classList.add('hidden');
            }
            // Compteur rouge E — visible seulement si > 0
            const elR = document.getElementById(`${player}_card_E_red`);
            if (elR) {
                elR.textContent = r;
                r > 0 ? elR.classList.remove('hidden') : elR.classList.add('hidden');
            }
        });
    }



    // ========= ÉVÉNEMENTS =========
    function determineCardAndPoints(player, group) {
        saveStateToHistory();
        let card='', points=0, endsMatch=false; const opponent = player==='left' ? 'right' : 'left';
        penalties[player]['group'+group]++; const lvl = penalties[player]['group'+group];
        switch(group) {
            case 1: card=lvl===1?'white':'yellow'; points=lvl===1?0:3; break;
            case 2: card=lvl===1?'yellow':'red'; points=lvl===1?3:5; break;
            case 3: if (lvl===1) { card='red'; points=5; } else { card='black'; endsMatch=true; } break;
            case 4: card='black'; endsMatch=true; break;
            default: return {card:'',points:0,endsMatch:false};
        }
        if (points > 0) applyScore(opponent, points);
        logEvent('faute', { side: player, beneficiary: opponent, points, card, group,
            detail: `Faute groupe ${group} → carton ${CARD_LABELS[card]}${points ? ` (+${points} adversaire)` : ''}` });
        updateCardDisplay(); signalEvent('card'); broadcastState();
        return {card, points, endsMatch};
    }

    function handleElimination(player) {
        if (isTimerRunning) { clearInterval(timerId); isTimerRunning = false; }
        startStopButton.textContent = 'MATCH TERMINÉ'; startStopButton.style.backgroundColor = 'gray'; resetBtn.style.display = 'block';
        const winner = player==='left' ? 'Combattant Vert' : 'Combattant Rouge'; const loser = player==='left' ? 'Combattant Rouge' : 'Combattant Vert';
        logEvent('elimination', { side: player, beneficiary: player === 'left' ? 'right' : 'left', detail: `Élimination (carton noir) — ${loser}` });
        showNotification(`⬛ CARTON NOIR\n${loser} éliminé(e)\n🏆 Victoire de ${winner}`, 'black'); broadcastState();
    }

    function showNotification(message, color) {
        let el = document.getElementById('notifOverlay');
        if (!el) {
            el = document.createElement('div'); el.id = 'notifOverlay';
            el.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.85);display:flex;justify-content:center;align-items:center;z-index:2000;cursor:pointer;';
            el.addEventListener('click', () => el.remove()); document.body.appendChild(el);
        }
        const bg={black:'#111',red:'#ff004c',yellow:'#e4c700',white:'#f0f6fc'}[color]||'#222';
        const fg=(color==='white'||color==='yellow')?'#111':'#fff';
        el.innerHTML = `<div style="background:${bg};color:${fg};padding:2em 3em;border-radius:15px;text-align:center;font-size:1.5em;font-weight:bold;max-width:80%;border:3px solid rgba(255,255,255,0.2);white-space:pre-line;">${message}<div style="margin-top:1em;font-size:.6em;opacity:.7;">Appuyer pour fermer</div></div>`;
        el.style.display = 'flex';
    }

    function startMedicalBreak() {
        if (isMedicalBreak) return;
        if (isTimerRunning) { clearInterval(timerId); isTimerRunning = false; startStopButton.textContent = 'START'; startStopButton.style.backgroundColor = 'green'; }
        isMedicalBreak = true; medicalOverlay.classList.remove('hidden');
        logEvent('pause', { undoable: false, detail: 'Pause médicale' });
        let t = 300; medicalChronoDisplay.textContent = formatTime(t);
        medicalTimerId = setInterval(() => { t--; medicalChronoDisplay.textContent = formatTime(t); broadcastState(); if (t <= 0) endMedicalBreak(); }, 1000);
        broadcastState();
    }

    function endMedicalBreak() {
        clearInterval(medicalTimerId); medicalOverlay.classList.add('hidden'); isMedicalBreak = false;
        logEvent('pause', { undoable: false, detail: 'Fin de la pause médicale' });
        showNotification('Fin de la pause médicale !\nLe match reprend.', 'white');
        setTimeout(() => { document.getElementById('notifOverlay')?.remove(); if (!isTimerRunning) startStopTimer(); }, 2000); broadcastState();
    }

    startStopButton.addEventListener('click', startStopTimer);
    startStopButton.addEventListener('click', requestWakeLock); // 1er geste : START
    resetBtn.addEventListener('click', showResetModal); // Ouvre la popup au lieu de reset direct
    undoBtn.addEventListener('click', undoLastAction);
    closeMedicalBtn.addEventListener('click', endMedicalBreak);
    quickTimer30s.addEventListener('click', () => setMatchTime(30));


//----------Bouton custom----------------------


    // Sélection des nouveaux éléments
    const timeModal = document.getElementById('timeModal');
    const confirmTimeBtn = document.getElementById('confirmTimeBtn');
    const inputMin = document.getElementById('inputMin');
    const inputSec = document.getElementById('inputSec');

    // Action pour ouvrir la popup
    customTimeBtn.addEventListener('click', () => {
        timeModal.classList.remove('hidden');
    });

    // Action pour valider le temps
    confirmTimeBtn.addEventListener('click', () => {
        const m = parseInt(inputMin.value) || 0;
        const s = parseInt(inputSec.value) || 0;
        setMatchTime(m * 60 + s);
        timeModal.classList.add('hidden');
    });



    document.getElementById('medicalBreakBtn').addEventListener('click', startMedicalBreak);
    if (castBtn) castBtn.addEventListener('click', showCastModal);
    matchChronoDisplay.addEventListener('click', () => chronoControls.classList.toggle('force-hide'));

    pointButtons.forEach(btn => btn.addEventListener('click', () => { 
        if (salvoArmed === btn.dataset.player) { addSalvoTarget(btn.dataset.player, parseInt(btn.dataset.points, 10)); return; }
        handlePointScored(btn.dataset.player, parseInt(btn.dataset.points, 10)); 
    }));

    // Pénalité sortie d'arène (mode équipe) — 3 pts adversaire, sans incrémenter relayTouches
    document.querySelectorAll('.penalty-exit-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const beneficiary = btn.dataset.beneficiary;
            saveStateToHistory();
            applyScore(beneficiary, getTeamValues().exitPenaltyPoints);
            logEvent('sortie', { side: btn.dataset.penalized, beneficiary, points: getTeamValues().exitPenaltyPoints,
                detail: `Sortie d'aire (+${getTeamValues().exitPenaltyPoints} adversaire)` });
            broadcastState();
        });
    });

    // Bonus riposte (open La Riposte des Amazones) — +2 pts, sans incrémenter relayTouches
    document.querySelectorAll('.bonus-riposte-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const beneficiary = btn.dataset.beneficiary;
            saveStateToHistory();
            applyScore(beneficiary, getTeamValues().riposteBonusPoints);
            logEvent('riposte', { side: beneficiary, beneficiary, points: getTeamValues().riposteBonusPoints,
                detail: `Bonus Riposte +${getTeamValues().riposteBonusPoints}` });
            broadcastState();
        });
    });
   
    faultButtons.forEach(btn => btn.addEventListener('click', () => { if (!btn.dataset.group) return; // Ignore les boutons Équipe E qui n'ont pas de data-group
    const s = determineCardAndPoints(btn.dataset.player, parseInt(btn.dataset.group, 10)); 
        if (s.endsMatch) handleElimination(btn.dataset.player); 
            }));
    document.addEventListener('keydown', (e) => {
        if (e.repeat || (document.activeElement && document.activeElement.tagName === 'INPUT')) return;
        const key = e.key.toLowerCase(); const code = e.code;
        const noMod = !e.shiftKey && !e.ctrlKey && !e.altKey; const shiftOnly = e.shiftKey && !e.ctrlKey && !e.altKey; const altOnly = e.altKey && !e.shiftKey && !e.ctrlKey;
        const pm = { 'KeyA':1,'KeyQ':1,'KeyZ':3,'KeyW':3,'KeyE':5 };
        if (code in pm && (noMod || shiftOnly) && salvoArmed === (noMod ? 'left' : 'right')) { e.preventDefault(); addSalvoTarget(salvoArmed, pm[code]); return; }
        if (code in pm) { if (noMod) { e.preventDefault(); saveStateToHistory(); applyScore('left', pm[code]); logEvent('point', { side: 'left', beneficiary: 'left', points: pm[code], target: pm[code], detail: `Touche cible ${TARGET_LETTERS[pm[code]]} +${pm[code]} (clavier)` }); broadcastState(); return; } if (shiftOnly) { e.preventDefault(); saveStateToHistory(); applyScore('right', pm[code]); logEvent('point', { side: 'right', beneficiary: 'right', points: pm[code], target: pm[code], detail: `Touche cible ${TARGET_LETTERS[pm[code]]} +${pm[code]} (clavier)` }); broadcastState(); return; } }
        const cm = { 'b':1,'j':2,'r':3,'n':4 };
        if (key in cm && !e.ctrlKey && (noMod||altOnly)) { e.preventDefault(); const s = determineCardAndPoints(noMod?'left':'right', cm[key]); if (s.endsMatch) handleElimination(noMod?'left':'right'); return; }
        if (key===' ') { e.preventDefault(); startStopTimer(); }
        if (key==='z' && e.ctrlKey) { e.preventDefault(); undoLastAction(); }
        if (e.key==='F5') { e.preventDefault(); showResetModal(); }
        if (code in pm) { 
        if (noMod) { e.preventDefault(); handlePointScored('left', pm[code]); return; } 
        if (shiftOnly) { e.preventDefault(); handlePointScored('right', pm[code]); return; } 
    }
    });

    // ========= WAKE LOCK (écran toujours allumé) =========
    const wakeLockSupported = ('wakeLock' in navigator);
    let wakeLockSentinel = null;
    let wakeLockPending  = false;
    let wakeLockArmed    = false; // vrai dès qu'un geste utilisateur a eu lieu
    let wakeLockError    = null;

    async function requestWakeLock() {
        wakeLockArmed = true;
        if (!wakeLockSupported || !settings.wakeLock) { updateWakeLockIndicator(); return; }
        if (wakeLockPending || (wakeLockSentinel && !wakeLockSentinel.released)) return;
        if (document.visibilityState !== 'visible') return;
        wakeLockPending = true;
        try {
            const sentinel = await navigator.wakeLock.request('screen');
            wakeLockError = null;
            sentinel.addEventListener('release', () => {
                if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
                updateWakeLockIndicator();
            });
            // L'utilisateur a pu désactiver l'option pendant la requête
            if (!settings.wakeLock) { sentinel.release().catch(() => {}); }
            else wakeLockSentinel = sentinel;
        } catch (err) {
            wakeLockError = err && err.name ? err.name : 'Erreur';
            console.warn('[WakeLock] Refusé :', err);
        } finally {
            wakeLockPending = false;
            updateWakeLockIndicator();
        }
    }

    async function releaseWakeLock() {
        const sentinel = wakeLockSentinel;
        wakeLockSentinel = null;
        if (sentinel) { try { await sentinel.release(); } catch (e) { /* déjà relâché */ } }
        updateWakeLockIndicator();
    }

    function updateWakeLockIndicator() {
        const el = document.getElementById('wakeLockStatus');
        const input = document.getElementById('setWakeLock');
        if (input) {
            input.checked  = wakeLockSupported && settings.wakeLock;
            input.disabled = !wakeLockSupported;
            const lbl = input.closest('.settings-switch');
            if (lbl) lbl.classList.toggle('disabled', !wakeLockSupported);
        }
        if (!el) return;
        let text, cls = '';
        if (!wakeLockSupported)                        { text = '🚫 Non supporté par ce navigateur'; cls = 'warn'; }
        else if (!settings.wakeLock)                   { text = '⏸ Désactivé'; }
        else if (wakeLockSentinel && !wakeLockSentinel.released) { text = '🔆 Actif'; cls = 'ok'; }
        else if (wakeLockError)                        { text = '⚠ Refusé par le système'; cls = 'warn'; }
        else if (!wakeLockArmed)                       { text = '⏳ Actif au premier appui'; }
        else                                           { text = '○ Inactif'; }
        el.textContent = text;
        el.className = 'settings-status' + (cls ? ' ' + cls : '');
    }

    // Le verrou est perdu quand la page passe en arrière-plan : on le reprend au retour
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && wakeLockArmed && settings.wakeLock) requestWakeLock();
    });

    // Premier geste utilisateur (exigé par le navigateur) : ouverture / première interaction
    const onFirstGesture = () => {
        document.removeEventListener('pointerdown', onFirstGesture, true);
        document.removeEventListener('keydown',     onFirstGesture, true);
        requestWakeLock();
    };
    document.addEventListener('pointerdown', onFirstGesture, true);
    document.addEventListener('keydown',     onFirstGesture, true);

    // ========= PANNEAU PARAMÈTRES =========
    const settingsModal    = document.getElementById('settingsModal');
    const settingsBtn      = document.getElementById('settingsBtn');
    const settingsCloseBtn = document.getElementById('settingsCloseBtn');

    function openSettings() {
        if (!settingsModal) return;
        renderSettingsPanel();
        settingsModal.classList.remove('hidden');
    }

    function closeSettings() {
        if (!settingsModal) return;
        settingsModal.classList.add('hidden');
        // Rend le focus au document : sinon un INPUT resté focalisé bloque les raccourcis clavier
        if (document.activeElement && settingsModal.contains(document.activeElement)) document.activeElement.blur();
    }

    function renderSettingsPanel() {
        const panel = settingsModal ? settingsModal.querySelector('.settings-panel') : null;
        if (panel) panel.classList.toggle('is-team', settings.mode === 'team');

        // Profils générés depuis PROFILES (ajout d'un profil = une entrée dans PROFILES)
        const segProfile = document.getElementById('segProfile');
        if (segProfile && segProfile.children.length !== Object.keys(PROFILES).length) {
            segProfile.innerHTML = '';
            Object.entries(PROFILES).forEach(([key, prof]) => {
                const b = document.createElement('button');
                b.type = 'button'; b.setAttribute('role', 'radio');
                b.dataset.value = key; b.textContent = prof.label;
                segProfile.appendChild(b);
            });
        }
        const markSeg = (id, value) => {
            const seg = document.getElementById(id);
            if (!seg) return;
            seg.querySelectorAll('button').forEach(b => {
                const on = b.dataset.value === value;
                b.classList.toggle('active', on);
                b.setAttribute('aria-checked', on ? 'true' : 'false');
            });
        };
        markSeg('segMode',    settings.mode);
        markSeg('segProfile', settings.profile);
        markSeg('segCardsE',  settings.cardsE);
        const salvoInput = document.getElementById('setSalvoStats');
        if (salvoInput) salvoInput.checked = settings.salvoStats;

        const tv = getTeamValues();
        [['setTouchesPerRelay', 'touchesPerRelay'], ['setPauseSeconds', 'pauseSeconds'],
         ['setExitPenaltyPoints', 'exitPenaltyPoints'], ['setRiposteBonusPoints', 'riposteBonusPoints']]
            .forEach(([id, key]) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = tv[key]; });
        document.querySelectorAll('.riposte-only').forEach(el => el.classList.toggle('hidden', !tv.showRiposte));

        updateWakeLockIndicator();
        updateFeedbackControls();
    }

    // Applique les réglages à l'interface de la tablette, puis rediffuse à la TV / OBS
    function applySettingsToUI() {
        const tv = getTeamValues();
        // Bouton Riposte : uniquement dans le profil qui le prévoit (caché par défaut)
        document.querySelectorAll('.riposte-ui').forEach(el => el.classList.toggle('hidden', !tv.showRiposte));
        // Cartons Jaune E / Rouge E : uniquement avec « Tous les cartons E »
        document.querySelectorAll('.card-E-extra').forEach(el => el.classList.toggle('hidden', settings.cardsE !== 'all'));
        // Bouton Salve : réglage « Statistiques des salves », mode Duel uniquement
        refreshSalvoUI();
        // Libellés dépendant des valeurs du profil
        document.querySelectorAll('.exit-pts').forEach(el => el.textContent = tv.exitPenaltyPoints);
        document.querySelectorAll('.riposte-pts').forEach(el => el.textContent = tv.riposteBonusPoints);
        ['teamTouchesMax', 'relayTouchesMax'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = tv.touchesPerRelay; });
        if (relayOverlay && relayOverlay.classList.contains('hidden') && relayTimerDisplay) relayTimerDisplay.textContent = formatTime(tv.pauseSeconds);
        renderSettingsPanel();
        broadcastState();
    }

    // ---- Confirmation générique (style des modales existantes) ----
    const confirmModal = document.getElementById('confirmModal');
    let confirmCallback = null;
    function showConfirm(message, onYes, yesLabel) {
        if (!confirmModal) { if (window.confirm(message)) onYes(); return; }
        document.getElementById('confirmMessage').textContent = message;
        document.getElementById('confirmYesBtn').textContent = yesLabel || 'Confirmer';
        confirmCallback = onYes;
        confirmModal.classList.remove('hidden');
    }
    function closeConfirm(accepted) {
        confirmModal.classList.add('hidden');
        const cb = confirmCallback; confirmCallback = null;
        if (accepted && cb) cb();
    }
    if (confirmModal) {
        document.getElementById('confirmYesBtn').addEventListener('click', () => closeConfirm(true));
        document.getElementById('confirmNoBtn').addEventListener('click', () => closeConfirm(false));
        confirmModal.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeConfirm(false); });
    }

    // Un match est « en cours » dès qu'il y a quelque chose à perdre
    function isMatchInProgress() {
        const anyPenalty = ['left', 'right'].some(p =>
            ['group1', 'group2', 'group3', 'group4'].some(g => penalties[p][g] > 0) ||
            ['group1', 'group2', 'group3'].some(g => teamPenaltiesE[p][g] > 0));
        return isTimerRunning || isMedicalBreak || relayPauseTimeRemaining > 0 ||
               currentMatchScoreLeft > 0 || currentMatchScoreRight > 0 ||
               relayTouches > 0 || anyPenalty || scoreHistory.length > 0 ||
               matchRunSeconds > 0 || matchLog.length > 0;
    }

    // Changement de mode Duel / Équipe : état propre, jamais de perte sans confirmation
    function requestCombatMode(mode) {
        if (mode !== 'duel' && mode !== 'team') return;
        if ((mode === 'team') === isTeamMode && settings.mode === mode) return;
        const doSwitch = () => {
            clearInterval(relayPauseTimerId);
            relayPauseTimeRemaining = 0;
            if (relayOverlay) relayOverlay.classList.add('hidden');
            document.getElementById('notifOverlay')?.remove();
            performReset();
            applyCombatModeUI(mode === 'team');
            settings.mode = mode;
            saveSettings();
            applySettingsToUI();
        };
        if (isMatchInProgress()) {
            showConfirm(`Un match est en cours.\nPasser en mode ${mode === 'team' ? 'Équipe' : 'Duel'} remettra le score, les cartons et le chrono à zéro.`, doSwitch, 'Changer de mode');
        } else doSwitch();
    }

    // ---- Branchement des contrôles du panneau ----
    const bindSeg = (id, handler) => {
        const seg = document.getElementById(id);
        if (seg) seg.addEventListener('click', (e) => {
            const b = e.target.closest('button[data-value]');
            if (b) handler(b.dataset.value);
        });
    };
    bindSeg('segMode', (v) => { requestCombatMode(v); renderSettingsPanel(); });
    bindSeg('segProfile', (v) => {
        if (!PROFILES[v] || v === settings.profile) return;
        settings.profile = v;
        settings.teamValues = {}; // nouveau profil = ses valeurs par défaut
        saveSettings(); applySettingsToUI();
    });
    bindSeg('segCardsE', (v) => {
        if (v === settings.cardsE) return;
        settings.cardsE = v;
        saveSettings(); applySettingsToUI();
    });
    [['setTouchesPerRelay', 'touchesPerRelay'], ['setPauseSeconds', 'pauseSeconds'],
     ['setExitPenaltyPoints', 'exitPenaltyPoints'], ['setRiposteBonusPoints', 'riposteBonusPoints']]
        .forEach(([id, key]) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('change', () => {
                const v = parseInt(el.value, 10);
                if (Number.isFinite(v)) settings.teamValues[key] = clampTeamValue(key, v);
                el.value = getTeamValues()[key];
                saveSettings(); applySettingsToUI();
            });
        });
    const resetProfileValuesBtn = document.getElementById('resetProfileValuesBtn');
    if (resetProfileValuesBtn) resetProfileValuesBtn.addEventListener('click', () => {
        settings.teamValues = {};
        saveSettings(); applySettingsToUI();
    });

    // ========= SON & VIBRATION (désactivés par défaut) =========
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    const soundSupported     = !!AudioCtor;
    const vibrationSupported = typeof navigator.vibrate === 'function';
    let audioCtx = null;

    // Bip court par événement, motif plus long pour la fin du temps : [fréquence Hz, début s, durée s]
    const FEEDBACK_PATTERNS = {
        card:     { tones: [[880, 0, 0.15]],                                   vibrate: [80] },
        relayEnd: { tones: [[660, 0, 0.18]],                                   vibrate: [150] },
        pauseEnd: { tones: [[523, 0, 0.25]],                                   vibrate: [250] },
        timeEnd:  { tones: [[880, 0, 0.25], [880, 0.35, 0.25], [660, 0.7, 0.9]], vibrate: [400, 150, 400, 150, 800] }
    };

    // L'AudioContext doit être créé / repris pendant un geste utilisateur
    function ensureAudioContext() {
        if (!soundSupported) return null;
        try {
            if (!audioCtx) audioCtx = new AudioCtor();
            if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
        } catch (e) { console.warn('[Son] AudioContext indisponible', e); audioCtx = null; }
        return audioCtx;
    }

    function playPattern(name) {
        const ctx = ensureAudioContext();
        const pattern = FEEDBACK_PATTERNS[name];
        if (!ctx || !pattern) return;
        try {
            const t0 = ctx.currentTime + 0.02;
            pattern.tones.forEach(([freq, start, dur]) => {
                const osc  = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'square';
                osc.frequency.value = freq;
                gain.gain.setValueAtTime(0.0001, t0 + start);
                gain.gain.exponentialRampToValueAtTime(0.2, t0 + start + 0.01);
                gain.gain.setValueAtTime(0.2, t0 + start + dur - 0.03);
                gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
                osc.connect(gain).connect(ctx.destination);
                osc.start(t0 + start);
                osc.stop(t0 + start + dur + 0.02);
            });
        } catch (e) { console.warn('[Son] Lecture impossible', e); }
    }

    function vibratePattern(name) {
        const pattern = FEEDBACK_PATTERNS[name];
        if (!vibrationSupported || !pattern) return;
        try { navigator.vibrate(pattern.vibrate); } catch (e) { /* ignoré */ }
    }

    // Point d'entrée unique : fin du temps, fin de pause, fin de relais, carton
    function signalEvent(name) {
        if (settings.sound)     playPattern(name);
        if (settings.vibration) vibratePattern(name);
    }

    function updateFeedbackControls() {
        const conf = [
            ['setSound',     'soundStatus',     'testSoundBtn',     soundSupported,     settings.sound],
            ['setVibration', 'vibrationStatus', 'testVibrationBtn', vibrationSupported, settings.vibration]
        ];
        conf.forEach(([inputId, statusId, testId, supported, on]) => {
            const input = document.getElementById(inputId);
            const status = document.getElementById(statusId);
            const test = document.getElementById(testId);
            if (input) {
                input.checked = supported && on;
                input.disabled = !supported;
                const lbl = input.closest('.settings-switch');
                if (lbl) lbl.classList.toggle('disabled', !supported);
            }
            if (status) {
                status.textContent = supported ? (on ? 'Activé' : 'Désactivé') : 'Non supporté';
                status.className = 'settings-status' + (!supported ? ' warn' : (on ? ' ok' : ''));
            }
            if (test) test.disabled = !supported;
        });
    }

    const setSoundInput = document.getElementById('setSound');
    if (setSoundInput) setSoundInput.addEventListener('change', () => {
        settings.sound = setSoundInput.checked && soundSupported;
        if (settings.sound) ensureAudioContext(); // geste utilisateur
        saveSettings(); updateFeedbackControls();
    });
    const setVibrationInput = document.getElementById('setVibration');
    if (setVibrationInput) setVibrationInput.addEventListener('change', () => {
        settings.vibration = setVibrationInput.checked && vibrationSupported;
        saveSettings(); updateFeedbackControls();
    });
    const testSoundBtn = document.getElementById('testSoundBtn');
    if (testSoundBtn) testSoundBtn.addEventListener('click', () => playPattern('timeEnd'));
    const testVibrationBtn = document.getElementById('testVibrationBtn');
    if (testVibrationBtn) testVibrationBtn.addEventListener('click', () => vibratePattern('timeEnd'));

    // Reprend l'AudioContext à chaque geste (iOS / Chrome le suspendent)
    document.addEventListener('pointerdown', () => { if (settings.sound) ensureAudioContext(); }, true);

    if (settingsBtn)      settingsBtn.addEventListener('click', openSettings);
    if (settingsCloseBtn) settingsCloseBtn.addEventListener('click', closeSettings);
    if (settingsModal) {
        settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) closeSettings(); });
        // Les touches tapées dans le panneau ne doivent pas déclencher les raccourcis du match
        settingsModal.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Escape') closeSettings();
        });
    }

    const setWakeLockInput = document.getElementById('setWakeLock');
    if (setWakeLockInput) {
        setWakeLockInput.addEventListener('change', () => {
            settings.wakeLock = setWakeLockInput.checked;
            saveSettings();
            if (settings.wakeLock) requestWakeLock(); else releaseWakeLock();
        });
    }

    // ========= JOURNAL DU MATCH =========
    // Ajoute une entrée : horodatage, chrono, type, côté, points, score après l'action.
    // « undoable » : l'entrée suit une sauvegarde d'historique et peut être annulée par undoLastAction.
    function logEvent(type, data = {}) {
        const now = new Date();
        if (!matchStartedAt) matchStartedAt = now;
        const { undoable = true, ...rest } = data;
        matchLog.push({
            id:              ++logSeq,
            timestamp:       now.toISOString(),
            chronoRemaining: formatTime(matchTimeInSeconds),
            elapsedSeconds:  matchRunSeconds,
            mode:            isTeamMode ? 'team' : 'duel',
            relay:           isTeamMode ? relayIndex : null,
            relayTouches:    isTeamMode ? relayTouches : null,
            type,
            side:            null,  // 'left' | 'right' : auteur de l'action (tireur fautif pour une faute)
            beneficiary:     null,  // côté qui reçoit les points
            points:          0,
            detail:          '',
            ...rest,
            scoreLeft:       currentMatchScoreLeft,
            scoreRight:      currentMatchScoreRight,
            relayScoreLeft:  relayScoreLeft,
            relayScoreRight: relayScoreRight,
            undoable,
            cancelled:       false
        });
        refreshSalvoUI();
    }

    // ========= SALVES (statistiques d'entraînement, mode Duel) =========
    // Une salve = plusieurs cibles touchées d'affilée par le même tireur ; seule la meilleure compte.
    // Saisie : 1er appui sur « Salve » → les cibles touchées forment la séquence (score inchangé)
    //          2e appui → la salve est validée : score + meilleure cible, en une seule action annulable.
    const salvoFeatureOn = () => settings.salvoStats && !isTeamMode;

    function addSalvoTarget(player, target) {
        if (salvoArmed !== player || !salvoFeatureOn()) { handlePointScored(player, target); return; }
        salvoBuffer.push(target);
        refreshSalvoUI();
    }

    // Enregistre la salve saisie : une entrée « point » pour la 1re cible (ouverture),
    // puis une entrée « salve » par cible enchaînée avec les points réellement ajoutés.
    function validateSalvo() {
        const player = salvoArmed;
        const targets = salvoBuffer.slice();
        salvoArmed = null; salvoBuffer.length = 0;
        if (!player || !targets.length) { refreshSalvoUI(); return; } // rien saisi : saisie annulée
        if (targets.length === 1) { handlePointScored(player, targets[0]); return; } // une seule cible = touche directe
        saveStateToHistory();
        const seq = targets.map(t => TARGET_LETTERS[t]).join(' → ');
        applyScore(player, targets[0]);
        logEvent('point', { side: player, beneficiary: player, points: targets[0], target: targets[0],
            detail: `Salve ${seq} : ouverture cible ${TARGET_LETTERS[targets[0]]} +${targets[0]}` });
        const startId = logSeq;
        let best = targets[0];
        targets.slice(1).forEach((target, i) => {
            const delta = Math.max(0, target - best);
            best = Math.max(best, target);
            if (delta > 0) applyScore(player, delta);
            logEvent('salve', { side: player, beneficiary: player, points: delta, target,
                salvoStartId: startId, salvoStep: i + 2, salvoBest: best,
                detail: `Salve ${seq} : cible ${TARGET_LETTERS[target]} (+${delta})` });
        });
        broadcastState();
    }

    function refreshSalvoUI() {
        const on = salvoFeatureOn();
        if (!on && salvoArmed) { salvoArmed = null; salvoBuffer.length = 0; }
        document.querySelectorAll('.salvo-btn').forEach(btn => {
            btn.classList.toggle('hidden', !on);
            const side = btn.dataset.player;
            const armed = salvoArmed === side;
            btn.disabled = !!salvoArmed && !armed; // une seule salve en saisie à la fois
            btn.classList.toggle('armed', armed);
            const seq = salvoBuffer.map(t => TARGET_LETTERS[t]).join(' → ');
            btn.textContent = !armed ? '⚡ Salve'
                : (salvoBuffer.length ? `✔ Valider ${seq}` : '⚡ Touchez les cibles…');
            const section = btn.closest('.points-section');
            if (section) section.classList.toggle('salvo-recording', armed);
        });
    }

    document.querySelectorAll('.salvo-btn').forEach(btn => btn.addEventListener('click', () => {
        const side = btn.dataset.player;
        if (salvoArmed === side) { validateSalvo(); return; }  // 2e appui : valider
        if (salvoArmed) return;
        salvoArmed = side; salvoBuffer.length = 0;               // 1er appui : début de la saisie
        refreshSalvoUI();
    }));

    const setSalvoStatsInput = document.getElementById('setSalvoStats');
    if (setSalvoStatsInput) setSalvoStatsInput.addEventListener('change', () => {
        settings.salvoStats = setSalvoStatsInput.checked;
        saveSettings(); applySettingsToUI();
    });

    // ========= STATISTIQUES DE FIN DE MATCH =========
    const statsModal = document.getElementById('statsModal');
    const sideLabel  = s => s === 'left' ? 'gauche' : (s === 'right' ? 'droite' : '');
    const escapeHTML = str => String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fighterName = side => side === 'left'
        ? ((leftNameInput && leftNameInput.value.trim()) || 'ROUGE')
        : ((rightNameInput && rightNameInput.value.trim()) || 'VERT');
    const formatDuration = sec => { const m = Math.floor(sec / 60), s2 = sec % 60; return `${m} min ${String(s2).padStart(2, '0')} s`; };

    function computeMatchSummary() {
        const active = matchLog.filter(e => !e.cancelled && e.type !== 'annulation');
        const blank = () => ({
            touches: { 1: 0, 3: 0, 5: 0 }, otherTouches: 0, corrections: 0,
            faults: { 1: 0, 2: 0, 3: 0, 4: 0 },
            cards: { white: 0, yellow: 0, red: 0, black: 0 },
            cardsE: { white: 0, yellow: 0, red: 0 },
            exits: 0, ripostes: 0, ripostePoints: 0,
            // Salves : par cible, touche directe / ouverture de salve / enchaînement en salve
            salvo: { count: 0, follows: 0, pointsGained: 0,
                     byTarget: { 1: { direct: 0, open: 0, inSalvo: 0 }, 3: { direct: 0, open: 0, inSalvo: 0 }, 5: { direct: 0, open: 0, inSalvo: 0 } } }
        });
        const fighters = { left: blank(), right: blank() };
        const relays = {};
        let elimination = null;
        const salvoOpeners = new Set(active.filter(e => e.type === 'salve').map(e => e.salvoStartId));

        active.forEach(e => {
            const f = e.side ? fighters[e.side] : null;
            switch (e.type) {
                case 'point':
                    if (e.correction) { fighters[e.beneficiary].corrections += e.points; }
                    else if (fighters[e.beneficiary].touches[e.points] !== undefined) fighters[e.beneficiary].touches[e.points]++;
                    else fighters[e.beneficiary].otherTouches++;
                    if (!e.correction) {
                        const bt = fighters[e.beneficiary].salvo.byTarget[e.target || e.points];
                        if (bt) {
                            if (salvoOpeners.has(e.id)) { bt.open++; fighters[e.beneficiary].salvo.count++; }
                            else bt.direct++;
                        }
                    }
                    break;
                case 'salve': {
                    const sv = fighters[e.beneficiary].salvo;
                    sv.follows++; sv.pointsGained += e.points;
                    if (sv.byTarget[e.target]) sv.byTarget[e.target].inSalvo++;
                    break;
                }
                case 'faute':
                    if (f) { f.faults[e.group] = (f.faults[e.group] || 0) + 1; if (e.card) f.cards[e.card]++; }
                    break;
                case 'carton_E':
                    if (f && e.card) f.cardsE[e.card]++;
                    break;
                case 'sortie':
                    if (f) f.exits++;
                    break;
                case 'riposte':
                    fighters[e.beneficiary].ripostes++; fighters[e.beneficiary].ripostePoints += e.points;
                    break;
                case 'elimination':
                    elimination = e;
                    break;
            }
            // Détail par relais (mode équipe)
            if (e.relay) {
                const r = relays[e.relay] || (relays[e.relay] = { relay: e.relay, touches: 0, left: 0, right: 0, cardsE: { left: 0, right: 0 } });
                if (e.type === 'point' && !e.correction) r.touches++;
                if (e.points > 0 && e.beneficiary) r[e.beneficiary] += e.points;
                if (e.type === 'carton_E' && e.side) r.cardsE[e.side]++;
            }
        });

        let winner = null, winReason = '';
        if (elimination) { winner = elimination.beneficiary; winReason = 'par élimination (carton noir)'; }
        else if (currentMatchScoreLeft !== currentMatchScoreRight) { winner = currentMatchScoreLeft > currentMatchScoreRight ? 'left' : 'right'; winReason = 'aux points'; }

        const date = matchStartedAt || new Date();
        return {
            date: date.toISOString(),
            dateLabel: date.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }),
            mode: isTeamMode ? 'team' : 'duel',
            profile: isTeamMode ? settings.profile : null,
            names: { left: fighterName('left'), right: fighterName('right') },
            score: { left: currentMatchScoreLeft, right: currentMatchScoreRight },
            winner, winnerName: winner ? fighterName(winner) : null, winReason,
            durationSeconds: matchRunSeconds,
            fighters,
            relays: Object.values(relays).sort((a, b) => a.relay - b.relay),
            eventCount: active.length
        };
    }

    function renderStats() {
        const sum = computeMatchSummary();
        const L = escapeHTML(sum.names.left), R = escapeHTML(sum.names.right);
        const fl = sum.fighters.left, fr = sum.fighters.right;
        const row = (label, a, b) => `<tr><th>${label}</th><td>${a}</td><td>${b}</td></tr>`;

        let html = `
            <div class="stats-head">
                <div class="stats-date">${escapeHTML(sum.dateLabel)}</div>
                <div class="stats-score">
                    <span class="stats-red">${L}<b>${sum.score.left}</b></span>
                    <span class="stats-vs">—</span>
                    <span class="stats-green"><b>${sum.score.right}</b>${R}</span>
                </div>
                <div class="stats-winner">${sum.winner ? `🏆 Victoire de ${escapeHTML(sum.winnerName)} ${sum.winReason}` : '🤝 Égalité'}</div>
                <div class="stats-meta">Durée de combat : ${formatDuration(sum.durationSeconds)}
                    · ${sum.mode === 'team' ? `Équipe — ${escapeHTML((PROFILES[sum.profile] || {}).label || '')}` : 'Duel'}</div>
            </div>
            <table class="stats-table">
                <thead><tr><th></th><th class="stats-red">${L}</th><th class="stats-green">${R}</th></tr></thead>
                <tbody>
                    ${row('Touches +1', fl.touches[1], fr.touches[1])}
                    ${row('Touches +3', fl.touches[3], fr.touches[3])}
                    ${row('Touches +5', fl.touches[5], fr.touches[5])}
                    ${(fl.corrections || fr.corrections) ? row('Corrections manuelles', fl.corrections, fr.corrections) : ''}
                    ${row('Fautes Grp 1 / 2 / 3 / 4', `${fl.faults[1]} / ${fl.faults[2]} / ${fl.faults[3]} / ${fl.faults[4]}`, `${fr.faults[1]} / ${fr.faults[2]} / ${fr.faults[3]} / ${fr.faults[4]}`)}
                    ${row('Cartons ⬜ 🟨 🟥 ⬛', `${fl.cards.white} · ${fl.cards.yellow} · ${fl.cards.red} · ${fl.cards.black}`, `${fr.cards.white} · ${fr.cards.yellow} · ${fr.cards.red} · ${fr.cards.black}`)}
                    ${sum.mode === 'team' || fl.exits || fr.exits ? row("Sorties d'aire", fl.exits, fr.exits) : ''}
                    ${(fl.ripostes || fr.ripostes) ? row('Bonus Riposte', `${fl.ripostes} (+${fl.ripostePoints})`, `${fr.ripostes} (+${fr.ripostePoints})`) : ''}
                    ${sum.mode === 'team' ? row('Cartons E ⬜ 🟨 🟥', `${fl.cardsE.white} · ${fl.cardsE.yellow} · ${fl.cardsE.red}`, `${fr.cardsE.white} · ${fr.cardsE.yellow} · ${fr.cardsE.red}`) : ''}
                </tbody>
            </table>`;

        // Salves (entraînement) : affiché si le réglage est actif ou si des salves ont été saisies
        if ((sum.mode === 'duel' && settings.salvoStats) || fl.salvo.follows || fr.salvo.follows) {
            const sl = fl.salvo, sr = fr.salvo;
            const avg = sv => sv.count ? ((sv.count + sv.follows) / sv.count).toFixed(1).replace('.', ',') : '–';
            const tgt = (sv, t) => `${sv.byTarget[t].direct} · ${sv.byTarget[t].open} · ${sv.byTarget[t].inSalvo}`;
            html += `<table class="stats-table stats-salvo">
                <thead><tr><th>⚡ Salves</th><th class="stats-red">${L}</th><th class="stats-green">${R}</th></tr></thead>
                <tbody>
                    ${row('Salves (cibles par salve)', `${sl.count} (${avg(sl)})`, `${sr.count} (${avg(sr)})`)}
                    <tr><th colspan="3" class="stats-legend">Par cible : directe · ouverture de salve · en salve</th></tr>
                    ${row('Cible A', tgt(sl, 1), tgt(sr, 1))}
                    ${row('Cible B', tgt(sl, 3), tgt(sr, 3))}
                    ${row('Cible C', tgt(sl, 5), tgt(sr, 5))}
                    ${row('Points gagnés en salve', `+${sl.pointsGained}`, `+${sr.pointsGained}`)}
                </tbody></table>`;
        }

        if (sum.mode === 'team' && sum.relays.length) {
            html += `<table class="stats-table stats-relays">
                <thead><tr><th>Relais</th><th>Touches</th><th class="stats-red">${L}</th><th class="stats-green">${R}</th><th>Cartons E</th></tr></thead>
                <tbody>${sum.relays.map(r => `<tr><th>${r.relay}</th><td>${r.touches}</td><td>${r.left}</td><td>${r.right}</td><td>${r.cardsE.left} / ${r.cardsE.right}</td></tr>`).join('')}
                <tr class="stats-total"><th>Total</th><td>${sum.relays.reduce((a, r) => a + r.touches, 0)}</td><td>${sum.score.left}</td><td>${sum.score.right}</td><td>${fl.cardsE.white + fl.cardsE.yellow + fl.cardsE.red} / ${fr.cardsE.white + fr.cardsE.yellow + fr.cardsE.red}</td></tr>
                </tbody></table>`;
        }
        html += `<div class="mc-footer">https://viickel.github.io/repeteur_ASL_FFE/</div>`;
        document.getElementById('statsCard').innerHTML = html;

        // Chronologie (les entrées annulées restent visibles, barrées)
        const timeline = matchLog.filter(e => e.type !== 'annulation');
        document.getElementById('statsTimeline').innerHTML = timeline.length
            ? timeline.map(e => {
                const who = e.side ? `<span class="${e.side === 'left' ? 'stats-red' : 'stats-green'}">${escapeHTML(fighterName(e.side))}</span> · ` : '';
                return `<li class="${e.cancelled ? 'cancelled' : ''}"><span class="tl-time">${e.relay ? `R${e.relay} ` : ''}${e.chronoRemaining}</span>
                    <span class="tl-text">${who}${escapeHTML(e.detail || LOG_TYPE_LABELS[e.type] || e.type)}${e.cancelled ? ' (annulé)' : ''}</span>
                    <span class="tl-score">${e.scoreLeft}–${e.scoreRight}</span></li>`;
            }).join('')
            : '<li class="tl-empty">Aucun événement enregistré.</li>';
        return sum;
    }

    function openStats() {
        if (!statsModal) return;
        renderStats();
        statsModal.classList.remove('hidden');
    }
    function closeStats() { if (statsModal) statsModal.classList.add('hidden'); }

    // ---- Export ----
    function exportBaseName() {
        const d = matchStartedAt || new Date();
        const p2 = n => String(n).padStart(2, '0');
        return `match_${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}h${p2(d.getMinutes())}`;
    }

    // Partage natif (mobile) si possible, sinon téléchargement Blob + a[download]
    async function saveOrShareFile(blob, filename) {
        const isMobile = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        if (isMobile && navigator.canShare && typeof File === 'function') {
            try {
                const file = new File([blob], filename, { type: blob.type });
                if (navigator.canShare({ files: [file] })) {
                    await navigator.share({ files: [file], title: filename });
                    return;
                }
            } catch (err) {
                if (err && err.name === 'AbortError') return; // partage annulé par l'utilisateur
                console.warn('[Export] Partage impossible, téléchargement à la place', err);
            }
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename; a.style.display = 'none';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    function exportCSV() {
        const cell = v => {
            const str = v === null || v === undefined ? '' : String(v);
            return /[;"\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
        };
        const header = ['N°', 'Horodatage', 'Chrono restant', 'Temps écoulé (s)', 'Mode', 'Relais', 'Type', 'Côté', 'Tireur',
                        'Bénéficiaire', 'Points', 'Carton', 'Groupe', 'Détail', 'Score Rouge', 'Score Vert',
                        'Relais Rouge', 'Relais Vert', 'Annulé', 'Cible', 'Salve n°', 'Étape de salve'];
        const openers = new Set(matchLog.filter(e => e.type === 'salve' && !e.cancelled).map(e => e.salvoStartId));
        const lines = matchLog.map(e => [
            e.id, new Date(e.timestamp).toLocaleString('fr-FR'), e.chronoRemaining, e.elapsedSeconds,
            e.mode === 'team' ? 'Équipe' : 'Duel', e.relay ?? '', LOG_TYPE_LABELS[e.type] || e.type,
            sideLabel(e.side), e.side ? fighterName(e.side) : '', sideLabel(e.beneficiary), e.points,
            e.card ? CARD_LABELS[e.card] : '', e.group ?? '', e.detail, e.scoreLeft, e.scoreRight,
            e.mode === 'team' ? e.relayScoreLeft : '', e.mode === 'team' ? e.relayScoreRight : '', e.cancelled ? 'oui' : 'non',
            e.target ? TARGET_LETTERS[e.target] : '',
            e.type === 'salve' ? e.salvoStartId : (openers.has(e.id) ? e.id : ''),
            e.type === 'salve' ? e.salvoStep : (openers.has(e.id) ? 1 : '')
        ].map(cell).join(';'));
        const csv = '\uFEFF' + [header.map(cell).join(';'), ...lines].join('\r\n');
        saveOrShareFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), exportBaseName() + '.csv');
    }

    function exportJSON() {
        const data = {
            application: 'Répéteur ASL-FFE',
            exportedAt: new Date().toISOString(),
            settings: { mode: settings.mode, profile: settings.profile, cardsE: settings.cardsE, teamValues: getTeamValues() },
            summary: computeMatchSummary(),
            matchLog
        };
        saveOrShareFile(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), exportBaseName() + '.json');
    }

    async function exportStatsImage(btn) {
        if (typeof html2canvas === 'undefined') { showNotification('Génération d\'image indisponible\n(html2canvas non chargé, connexion requise)', 'yellow'); return; }
        const original = btn.innerHTML;
        btn.innerHTML = '⏳ Génération...'; btn.disabled = true;
        try {
            const canvas = await html2canvas(document.getElementById('statsCard'), { backgroundColor: '#0d1117', scale: 2 });
            const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
            if (blob) await saveOrShareFile(blob, exportBaseName() + '.png');
        } catch (err) { console.error(err); alert("Erreur d'image"); }
        btn.innerHTML = original; btn.disabled = false;
    }

    if (statsModal) {
        document.getElementById('statsBtn')?.addEventListener('click', openStats);
        document.getElementById('statsCloseBtn').addEventListener('click', closeStats);
        document.getElementById('exportCsvBtn').addEventListener('click', exportCSV);
        document.getElementById('exportJsonBtn').addEventListener('click', exportJSON);
        const imgBtn = document.getElementById('exportImgBtn');
        imgBtn.addEventListener('click', () => exportStatsImage(imgBtn));
        statsModal.addEventListener('click', (e) => { if (e.target === statsModal) closeStats(); });
        statsModal.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeStats(); });
    }

    // ========= MISE À JOUR DE L'APPLICATION (service worker) =========
    // Le nouveau worker attend (pas de skipWaiting automatique) : l'utilisateur
    // confirme via le bandeau, jamais pendant que le chrono tourne.
    const updateBanner     = document.getElementById('updateBanner');
    const updateBannerText = document.getElementById('updateBannerText');
    const updateBannerBtn  = document.getElementById('updateBannerBtn');
    let swRegistration  = null;
    let waitingWorker   = null;
    let waitingVersion  = null;
    let activeVersion   = null;
    let updateDismissed = false;
    let reloadRequested = false;
    let isTVDisplay     = false; // vrai une fois la page passée en affichage TV

    const isMatchClockBusy = () => isTimerRunning || isMedicalBreak || relayPauseTimeRemaining > 0;

    function querySWVersion(worker) {
        return new Promise((resolve) => {
            if (!worker || typeof MessageChannel !== 'function') return resolve(null);
            const channel = new MessageChannel();
            const timeout = setTimeout(() => resolve(null), 1500); // ancien worker : pas de réponse
            channel.port1.onmessage = (e) => { clearTimeout(timeout); resolve(e.data && e.data.version || null); };
            try { worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]); }
            catch (err) { clearTimeout(timeout); resolve(null); }
        });
    }

    function updateVersionLabel() {
        const el = document.getElementById('appVersionLabel');
        if (el) {
            let text = activeVersion ? `Version ${activeVersion}` :
                       ('serviceWorker' in navigator ? 'Version inconnue' : 'Version inconnue (hors PWA)');
            if (waitingWorker) text += ` — nouvelle version ${waitingVersion || ''} disponible`.replace('  ', ' ');
            el.textContent = text;
        }
        const btn = document.getElementById('settingsUpdateBtn');
        if (btn) {
            btn.classList.toggle('hidden', !waitingWorker);
            btn.disabled = isMatchClockBusy();
            btn.textContent = btn.disabled ? 'Disponible après le match' : 'Mettre à jour';
        }
    }

    function refreshUpdateBanner() {
        updateVersionLabel();
        if (!updateBanner) return;
        if (!waitingWorker || updateDismissed || isTVDisplay) { updateBanner.classList.add('hidden'); return; }
        const busy = isMatchClockBusy();
        updateBanner.classList.remove('hidden');
        updateBanner.classList.toggle('busy', busy);
        updateBannerText.textContent = busy
            ? 'Nouvelle version disponible après le match'
            : 'Nouvelle version disponible';
        updateBannerBtn.disabled = busy;
    }

    function onUpdateWaiting(worker) {
        if (!worker || !navigator.serviceWorker.controller) return; // 1re installation : rien à proposer
        waitingWorker = worker;
        updateDismissed = false;
        querySWVersion(worker).then(v => { waitingVersion = v; refreshUpdateBanner(); });
        refreshUpdateBanner();
    }

    function applyUpdate() {
        if (!waitingWorker || isMatchClockBusy()) { refreshUpdateBanner(); return; }
        const go = () => {
            if (!waitingWorker || isMatchClockBusy()) { refreshUpdateBanner(); return; }
            reloadRequested = true;
            waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        };
        if (isMatchInProgress()) {
            showConfirm('La mise à jour recharge l\'application.\nLe match en cours (score, cartons, statistiques) sera perdu.', go, 'Mettre à jour');
        } else go();
    }

    if ('serviceWorker' in navigator) {
        // Rechargement unique, seulement après un clic sur « Mettre à jour »
        let reloading = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!reloadRequested || reloading) return;
            reloading = true;
            window.location.reload();
        });

        navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' })
            .then((reg) => {
                if (!reg) return;
                swRegistration = reg;
                navigator.serviceWorker.ready
                    .then(r => querySWVersion(r.active))
                    .then(v => { activeVersion = v; updateVersionLabel(); });
                if (reg.waiting) onUpdateWaiting(reg.waiting);
                reg.addEventListener('updatefound', () => {
                    const installing = reg.installing;
                    if (!installing) return;
                    installing.addEventListener('statechange', () => {
                        if (installing.state === 'installed') onUpdateWaiting(reg.waiting || installing);
                    });
                });
                // Vérifications régulières (tablettes laissées ouvertes longtemps)
                setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') reg.update().catch(() => {});
                });
            })
            .catch(err => { console.warn('[PWA] Erreur SW:', err); updateVersionLabel(); });

        // Le bandeau suit l'état du chrono (grisé pendant le combat)
        setInterval(() => { if (waitingWorker) refreshUpdateBanner(); }, 1000);
    } else {
        updateVersionLabel();
    }

    if (updateBannerBtn) updateBannerBtn.addEventListener('click', applyUpdate);
    document.getElementById('updateBannerClose')?.addEventListener('click', () => { updateDismissed = true; refreshUpdateBanner(); });
    document.getElementById('settingsUpdateBtn')?.addEventListener('click', applyUpdate);

    // ========= INITIALISATION DES RÉGLAGES =========
    if (settings.mode === 'team') applyCombatModeUI(true);
    applySettingsToUI();
    updateWakeLockIndicator();
    updateCardDisplay();

    // ========= CAST : reprise automatique après un rechargement =========
    {
        const m = /^#tv=(ASL-\d{4})$/i.exec(window.location.hash || '');
        if (m) {
            initPeerAsTV(m[1].toUpperCase()); // la TV relance son affichage
        } else {
            const remembered = readRememberedCastCode();
            if (remembered) initPeerAsController(remembered); // la tablette reprend son code
        }
    }

});
