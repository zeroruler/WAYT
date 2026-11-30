'use strict';
// WebRTC P2P: 두 사람이 서버를 거치지 않고 직접 입력을 주고받는다 (지연이 서버 중계의 몇 분의 1).
// 연결 협상(SDP·ICE 후보 교환)만 방 서버 WebSocket 으로 한다: rtc{sdp} / rtc{cand}
// 데이터 채널은 순서 보장·재전송 없이 연다 (늦게 오는 입력은 쓸모없음 — 넷코드가 알아서 다시 보낸다).
// 직접 연결이 안 되는 네트워크(회사·학교 방화벽 등)면 open 이 false 로 남고, 그동안 입력은 서버 중계로 간다.

// 공개 STUN: 내 공인 주소를 알아내는 용도 (데이터는 거치지 않음)
const RTC_ICE_SERVERS = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];

// conn: 방 서버 연결 (connectRoom). onMessage: 상대가 데이터 채널로 보낸 메시지
function createP2P(conn, onMessage) {
  const p = { open: false, state: 'connecting', closed: false };
  let pc = null, dc = null, pending = [];

  function setup() {
    pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    pc.onicecandidate = (e) => { if (e.candidate) conn.send({ t: 'rtc', cand: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') { p.open = false; if (!p.closed) p.state = 'failed'; }
    };
    pc.ondatachannel = (e) => bind(e.channel);
  }

  function bind(channel) {
    dc = channel;
    dc.onopen = () => { p.open = true; p.state = 'p2p'; };
    dc.onclose = () => { p.open = false; if (!p.closed) p.state = 'failed'; };
    dc.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      onMessage(m);
    };
  }

  // 방장(slot 0)이 연결을 시작한다
  p.start = async () => {
    try {
      setup();
      bind(pc.createDataChannel('game', { ordered: false, maxRetransmits: 0 }));
      await pc.setLocalDescription(await pc.createOffer());
      conn.send({ t: 'rtc', sdp: pc.localDescription.toJSON() });
    } catch (err) { p.state = 'failed'; }
  };

  // 방 서버로 받은 rtc 메시지
  p.receive = async (m) => {
    try {
      if (m.sdp) {
        if (!pc) setup();
        await pc.setRemoteDescription(m.sdp);
        if (m.sdp.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          conn.send({ t: 'rtc', sdp: pc.localDescription.toJSON() });
        }
        for (const c of pending) await pc.addIceCandidate(c).catch(() => {});
        pending = [];
      } else if (m.cand) {
        if (!pc || !pc.remoteDescription) pending.push(m.cand); // 연결 설명보다 먼저 온 후보는 잠시 보관
        else await pc.addIceCandidate(m.cand).catch(() => {});
      }
    } catch (err) { p.state = 'failed'; }
  };

  // 보낼 수 있으면 true (못 보내면 호출한 쪽이 서버 중계로 보낸다)
  p.send = (obj) => {
    if (!p.open || !dc || dc.readyState !== 'open') return false;
    try { dc.send(JSON.stringify(obj)); return true; } catch (err) { return false; }
  };

  p.close = () => {
    p.closed = true; p.open = false;
    try { if (pc) pc.close(); } catch (err) { /* 무시 */ }
  };

  // 10초 안에 안 열리면 서버 중계로 계속 (표시용)
  setTimeout(() => { if (!p.open && !p.closed) p.state = 'relay'; }, 10000);
  return p;
}
