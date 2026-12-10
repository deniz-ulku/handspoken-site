// Built-in call: browser to browser, nothing to install. Share a link, the other person opens it.
// - your camera goes out with your signed sentences drawn in its corner (OutputFeed canvas)
// - your microphone + the spoken translation of your signs go out as one audio track
// - every line (signed or spoken, with the speaker's name) goes over a data channel into both chat panels
// Signalling: /ws/room/<code> (worker/index.js). Media is peer-to-peer.

const ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

export function newRoomCode() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint8Array(6));
  return [...b].map(x => a[x % a.length]).join('');
}
export function roomLink(code) { return `${location.origin}${location.pathname}?oda=${code}`; }

export class Call {
  /**
   * @param {object} o
   * @param {() => MediaStream} o.video   outgoing video (camera with captions)
   * @param {(mic: MediaStream) => MediaStream} o.audio   mixes mic + voice into one stream
   * @param {string} o.name
   */
  constructor({ video, audio, name, onRemote, onLine, onState }) {
    Object.assign(this, { getVideo: video, getAudio: audio, name, onRemote, onLine, onState });
    this.ws = null; this.pc = null; this.dc = null; this.code = null; this.peer = null; this.mic = null;
    this.caller = false; this.closed = false; this.pending = []; this.wsOk = false;
  }
  get active() { return !!this.ws && !this.closed; }
  state(s, detail) { this.st = s; this.onState?.(s, detail); }

  async join(code) {
    this.code = code; this.closed = false; this.wsOk = false;
    if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) { this.state('error', 'Bu tarayıcı görüntülü görüşmeyi desteklemiyor. Safari, Chrome ya da Firefox’ta aç.'); return false; }
    if (!this.mic) {
      try { this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
      catch (e) { this.state('error', 'Mikrofon açılamadı: ' + e.message); return false; }
    }
    this.out = new MediaStream([...this.getVideo().getVideoTracks(), ...this.getAudio(this.mic).getAudioTracks()]);
    if (!this.byeHook) { this.byeHook = () => this.bye(); addEventListener('pagehide', this.byeHook); }
    this.openWs(0);
    this.state('waiting');
    return true;
  }

  /** Signalling socket. It only matters while connecting: if it drops mid-call the peer-to-peer call keeps going and the
   *  socket quietly reconnects (backoff 1, 2, 4… 15 s). Only a first connect that never opens is an error (room full). */
  openWs(attempt) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    // static hosts without a server (GitHub Pages copy) use the Cloudflare call rooms
    const host = location.hostname.endsWith('github.io') ? 'handspoken-tr.pages.dev' : location.host;
    const ws = this.ws = new WebSocket(`${proto}//${host}/ws/room/${this.code}`);
    ws.onopen = () => { this.wsOk = true; attempt = 0; ws.send(JSON.stringify({ type: 'hello', name: this.name })); };
    ws.onmessage = e => { if (this.ws === ws) this.onSignal(JSON.parse(e.data)); };
    ws.onclose = () => {
      if (this.closed || this.ws !== ws) return;
      if (!this.wsOk) { this.state('error', 'Oda dolu ya da bağlantı kurulamadı.'); return; }
      clearTimeout(this.retry);
      this.retry = setTimeout(() => { if (!this.closed && this.ws === ws) this.openWs(attempt + 1); }, Math.min(15000, 1000 * 2 ** attempt));
    };
  }
  /** tell the other side I'm hanging up (data channel is faster than the server noticing a closed tab) */
  bye() { try { if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify({ t: 'bye' })); } catch { } }
  peerGone() { this.hangupPeer(); if (!this.closed) this.state('waiting', 'left'); }

  async onSignal(m) {
    if (m.type === 'welcome') {
      this.me = m.id;
      if (this.pc?.connectionState === 'connected') return;            // my socket reconnected mid-call: nothing to redo
      if (this.pc) this.hangupPeer();
      if (m.peers.length) { this.peer = m.peers[0]; this.connect(true); }   // second in: I make the one and only offer
      return;
    }
    if (m.type === 'joined') {
      if (this.pc?.connectionState === 'connected') return;            // their socket reconnected mid-call
      if (this.pc) this.hangupPeer();
      this.peer = m.peer; this.state('connecting', m.peer.name); return;
    }
    if (m.type === 'left') { if (this.pc?.connectionState !== 'connected') this.peerGone(); return; }
    if (m.type !== 'signal') return;
    const d = m.data;
    try {
      if (d.description?.type === 'offer') {
        // answerer: take the offer, put my camera + voice on the transceivers it created, answer. No second offer ever,
        // so the two browsers can never both be "offering" at once.
        if (this.pc && this.caller) return;
        if (!this.pc) this.connect(false);
        await this.pc.setRemoteDescription(d.description);
        for (const t of this.out.getTracks()) {
          const tr = this.pc.getTransceivers().find(x => !x.sender.track && x.receiver.track?.kind === t.kind);
          if (tr) { await tr.sender.replaceTrack(t); tr.direction = 'sendrecv'; tr.sender.setStreams?.(this.out); }
          else this.pc.addTrack(t, this.out);
        }
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        this.signal({ description: this.pc.localDescription });
        for (const c of this.pending.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
      } else if (d.description?.type === 'answer') {
        if (!this.pc || this.pc.signalingState !== 'have-local-offer') return;
        await this.pc.setRemoteDescription(d.description);
        for (const c of this.pending.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
      } else if (d.candidate) {
        if (!this.pc || !this.pc.remoteDescription) this.pending.push(d.candidate);
        else await this.pc.addIceCandidate(d.candidate).catch(() => {});
      }
    } catch (e) { console.warn('signal', e); }
  }
  signal(data) { this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ type: 'signal', data })); }

  connect(caller) {
    const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
    this.caller = caller; this.pending = [];
    if (caller) {
      for (const t of this.out.getTracks()) pc.addTrack(t, this.out);
      pc.onnegotiationneeded = async () => {
        try { await pc.setLocalDescription(await pc.createOffer()); this.signal({ description: pc.localDescription }); }
        catch (e) { console.warn(e); }
      };
    }
    pc.onicecandidate = e => e.candidate && this.signal({ candidate: e.candidate });
    pc.ontrack = e => this.onRemote?.(e.streams[0] || new MediaStream([e.track]), this.peer);
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') this.state('connected', this.peer?.name);
      else if (s === 'failed') { this.state('error', 'Bağlantı kurulamadı (ağ engelliyor olabilir).'); if (this.caller) pc.restartIce?.(); }
      else if (s === 'disconnected') this.state('connecting', this.peer?.name);
    };
    const wire = dc => {
      this.dc = dc;
      const opened = () => { dc.send(JSON.stringify({ t: 'hi', name: this.name })); for (const m of this.queue || []) dc.send(JSON.stringify(m)); this.queue = []; };
      dc.onopen = opened;
      if (dc.readyState === 'open') opened();
      dc.onclose = () => { if (this.dc === dc) this.peerGone(); };
      dc.onmessage = e => { try { const m = JSON.parse(e.data); if (m.t === 'bye') this.peerGone(); else if (m.t === 'hi') { this.peer = { ...this.peer, name: m.name }; this.state(this.st, m.name); } else this.onLine?.(m, this.peer); } catch { } };
    };
    if (caller) wire(pc.createDataChannel('lines', { ordered: true }));
    else pc.ondatachannel = e => wire(e.channel);
    this.state('connecting', this.peer?.name);
  }
  /** send a line (what I signed or said) to the other side */
  send(m) {
    if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(m));
    else (this.queue ||= []).push(m);
  }
  setName(n) { this.name = n; this.send({ t: 'hi', name: n }); }
  hangupPeer() { try { this.pc?.close(); } catch { } this.pc = null; this.dc = null; this.peer = null; this.onRemote?.(null); }
  leave() {
    this.bye();
    this.closed = true; clearTimeout(this.retry);
    if (this.byeHook) { removeEventListener('pagehide', this.byeHook); this.byeHook = null; }
    this.hangupPeer();
    try { this.ws?.close(); } catch { }
    this.ws = null;
    this.mic?.getTracks().forEach(t => t.stop()); this.mic = null;
    this.state('idle');
  }
  async stats() {
    if (!this.pc) return null;
    const r = { audioIn: 0, videoIn: 0, audioOut: 0, videoOut: 0 };
    (await this.pc.getStats()).forEach(s => {
      if (s.type === 'inbound-rtp') r[s.kind + 'In'] = s.bytesReceived;
      if (s.type === 'outbound-rtp') r[s.kind + 'Out'] = s.bytesSent;
    });
    return r;
  }
}
