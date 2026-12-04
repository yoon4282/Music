import { useCallback, useEffect, useRef, useState } from 'react';
import Peer from 'peerjs';
import { PEER_OPTIONS } from '../lib/peer.js';
import { reorderLocal } from '../lib/queue.js';
import { createRelayConn, onRelay, sendRelay } from '../lib/relay.js';
import { getGuestId } from '../lib/identity.js';

const P2P_TIMEOUT = 8000; // 이 시간 안에 P2P가 안 열리면 중계 모드로 전환
const PING_INTERVAL = 10000;
const HOST_SILENCE_LIMIT = 30000;
const P2P_PING_INTERVAL = 5000; // P2P 연결도 주기적으로 호스트 생존 확인
const P2P_SILENCE_LIMIT = 12000; // 이 시간 동안 호스트 응답이 없으면 끊긴 것으로 판단
// 연결이 안 된 채 이 시간이 지나면 '실패'로 표시 (자동 재시도는 뒤에서 계속됨)
const FIRST_CONNECT_LIMIT = 20000; // 처음 접속
const RECONNECT_LIMIT = 30000; // 연결됐다가 끊긴 뒤

/**
 * 화면에 보여줄 연결 상태 (4가지)
 *  - connecting   : 처음 접속 중
 *  - connected    : 연결됨
 *  - reconnecting : 연결됐다가 끊겨서 다시 연결 중
 *  - failed       : 방이 없음(종료·잘못된 코드) 또는 오래 연결이 안 됨
 *                   → 실패 상태에서도 자동 재연결은 계속, 성공하면 바로 connected로 바뀜
 * failReason: 'not-found' | 'timeout'
 */
export function deriveConnState({ raw, everConnected, stalled }) {
  if (raw === 'connected') return { state: 'connected', failReason: null };
  if (raw === 'not-found') return { state: 'failed', failReason: 'not-found' };
  if (stalled) return { state: 'failed', failReason: 'timeout' };
  return { state: everConnected ? 'reconnecting' : 'connecting', failReason: null };
}

/**
 * 게스트 쪽: 호스트에 연결해 상태를 수신.
 * 1) WebRTC P2P 데이터 채널 시도
 * 2) 방화벽으로 막히면 시그널링 서버 WebSocket을 통한 중계 모드로 자동 전환
 */
export function useGuestRoom({ hostId, nickname, onToast }) {
  // 내부 상태: connecting | connected | reconnecting | not-found  (화면용 4단계는 deriveConnState로 변환)
  const [status, setStatus] = useState('connecting');
  const [nonce, setNonce] = useState(0); // '다시 연결' 버튼 → 연결을 처음부터 새로 시작
  const [stalled, setStalled] = useState(false);
  const everConnectedRef = useRef(false);
  const lostSinceRef = useRef(Date.now()); // 연결이 안 된 상태가 시작된 시각
  const [mode, setMode] = useState('p2p'); // p2p | relay
  const [room, setRoom] = useState(null); // { current, queue, isPlaying, guestCount }

  const connRef = useRef(null);
  const nicknameRef = useRef(nickname);
  const onToastRef = useRef(onToast);
  nicknameRef.current = nickname;
  onToastRef.current = onToast;

  useEffect(() => {
    setStatus('connecting');
    setMode('p2p');
    let disposed = false;
    let retryTimer = null;
    let openTimer = null;
    let pingTimer = null;
    let attempts = 0;
    let relayMode = false;
    let everOpened = false; // P2P가 한 번이라도 열렸는지
    let hostMissing = false; // 시그널링 서버에 해당 방(호스트 ID)이 없음
    let lastProbe = 0;
    let lastHostMessage = 0;
    let p2pHeartbeat = null;
    let hostAnswersPing = false; // 예전 버전 호스트는 P2P ping에 답하지 않으므로, 한 번이라도 답한 경우에만 끊김 판단
    const peer = new Peer(PEER_OPTIONS);

    const handleHostMessage = (msg) => {
      lastHostMessage = Date.now();
      if (msg?.type === 'pong') hostAnswersPing = true;
      else if (msg?.type === 'state') setRoom(msg.state);
      else if (msg?.type === 'toast') onToastRef.current?.(msg.message, msg.kind);
      else if (msg?.type === 'host-left') onHostLeft();
    };

    /** 호스트가 화면을 닫았다고 알려옴 → 바로 '재연결 중'으로, 재시도는 기존 로직대로 */
    function onHostLeft() {
      if (disposed) return;
      setStatus('reconnecting');
      if (relayMode) {
        lastHostMessage = 0; // 다음 ping 주기에 호스트 존재 여부 확인(probe)
        lastProbe = 0;
        return;
      }
      const conn = connRef.current;
      connRef.current = null; // onLost가 중복 처리하지 않도록
      clearInterval(p2pHeartbeat);
      try { conn?.close(); } catch { /* ignore */ }
      scheduleRetry();
    }

    const scheduleRetryForce = () => {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, 5000);
    };

    const scheduleRetry = () => {
      if (disposed || relayMode) return;
      clearTimeout(retryTimer);
      attempts += 1;
      retryTimer = setTimeout(connect, Math.min(1000 * 2 ** Math.min(attempts, 4), 15000));
    };

    // ── 중계 모드 ──
    const offRelay = onRelay(peer, (src, msg) => {
      if (src !== hostId || !relayMode) return;
      hostMissing = false;
      if (msg?.type === 'pong') lastHostMessage = Date.now();
      else handleHostMessage(msg);
      if (msg?.type !== 'host-left') setStatus('connected');
    });

    const startRelay = () => {
      if (disposed || relayMode) return;
      if (hostMissing) {
        // 방 자체가 없으면 중계해도 소용없음 → '방을 찾을 수 없음' 유지하고 P2P로 계속 확인
        scheduleRetryForce();
        return;
      }
      relayMode = true;
      clearTimeout(retryTimer);
      try { connRef.current?.close(); } catch { /* ignore */ }
      connRef.current = createRelayConn(peer, hostId);
      setMode('relay');
      setStatus('connecting');
      lastHostMessage = Date.now();
      sendRelay(peer, hostId, { type: 'hello', nickname: nicknameRef.current, guestId: getGuestId() });
      pingTimer = setInterval(() => {
        if (peer.disconnected && !peer.destroyed) peer.reconnect();
        sendRelay(peer, hostId, { type: 'ping', nickname: nicknameRef.current, guestId: getGuestId() });
        if (Date.now() - lastHostMessage > HOST_SILENCE_LIMIT) {
          setStatus((st) => (st === 'not-found' ? st : 'reconnecting'));
          // 호스트가 아직 존재하는지 확인 (없으면 peer-unavailable 에러로 알 수 있음)
          if (Date.now() - lastProbe > 30000) {
            lastProbe = Date.now();
            const probe = peer.connect(hostId, { reliable: true });
            probe.on('open', () => probe.close());
            setTimeout(() => { try { probe.close(); } catch { /* ignore */ } }, 20000);
          }
        }
      }, PING_INTERVAL);
    };

    // ── P2P 모드 ──
    function connect() {
      if (disposed || peer.destroyed || relayMode) return;
      if (peer.disconnected) peer.reconnect();
      hostMissing = false;
      const conn = peer.connect(hostId, {
        reliable: true,
        metadata: { nickname: nicknameRef.current, guestId: getGuestId() },
      });
      connRef.current = conn;

      clearTimeout(openTimer);
      openTimer = setTimeout(() => {
        if (!disposed && connRef.current === conn && !conn.open) startRelay();
      }, P2P_TIMEOUT);

      conn.on('open', () => {
        clearTimeout(openTimer);
        everOpened = true;
        attempts = 0;
        lastHostMessage = Date.now();
        setStatus('connected');
        conn.send({ type: 'hello', nickname: nicknameRef.current, guestId: getGuestId() });
        // 호스트 생존 확인 (브라우저가 P2P 끊김을 알아차리는 데 30초 넘게 걸릴 수 있음)
        clearInterval(p2pHeartbeat);
        p2pHeartbeat = setInterval(() => {
          if (disposed || connRef.current !== conn) return clearInterval(p2pHeartbeat);
          try { conn.send({ type: 'ping' }); } catch { /* ignore */ }
          if (hostAnswersPing && Date.now() - lastHostMessage > P2P_SILENCE_LIMIT) {
            clearInterval(p2pHeartbeat);
            connRef.current = null;
            try { conn.close(); } catch { /* ignore */ }
            setStatus('reconnecting');
            scheduleRetry();
          }
        }, P2P_PING_INTERVAL);
      });
      conn.on('data', handleHostMessage);
      const onLost = () => {
        if (disposed || connRef.current !== conn || relayMode) return;
        clearTimeout(openTimer);
        clearInterval(p2pHeartbeat);
        if (hostMissing) return; // 방이 없어서 실패한 것 → 재시도는 에러 핸들러가 처리
        // 한 번도 열리지 못하고 실패 → 방화벽이 P2P를 막는 네트워크. 바로 중계 모드로.
        if (!everOpened) {
          startRelay();
          return;
        }
        // 잘 되던 P2P가 끊김 → P2P 재시도
        setStatus('reconnecting');
        scheduleRetry();
      };
      conn.on('close', onLost);
      conn.on('error', onLost);
    }

    peer.on('open', () => {
      if (!relayMode) connect();
    });
    peer.on('error', (err) => {
      if (disposed) return;
      if (err.type === 'peer-unavailable') {
        hostMissing = true;
        setStatus('not-found');
        if (!relayMode) scheduleRetryForce();
        return;
      }
      if (relayMode) return; // 중계 모드에서는 호스트 응답 여부(ping/pong)로만 상태 판단
      if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(err.type)) {
        setStatus('reconnecting');
        scheduleRetry();
      }
    });
    peer.on('disconnected', () => {
      if (!disposed && !peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 1000);
    });

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearTimeout(openTimer);
      clearInterval(pingTimer);
      clearInterval(p2pHeartbeat);
      if (relayMode) sendRelay(peer, hostId, { type: 'bye' });
      offRelay();
      peer.destroy();
    };
  }, [hostId, nonce]);

  // 연결이 안 된 시간이 길어지면 '실패'로 (자동 재시도는 계속)
  useEffect(() => {
    if (status === 'connected') {
      everConnectedRef.current = true;
      setStalled(false);
      return undefined;
    }
    const limit = everConnectedRef.current ? RECONNECT_LIMIT : FIRST_CONNECT_LIMIT;
    const check = () => setStalled(Date.now() - lostSinceRef.current > limit);
    check();
    const t = setInterval(check, 1000);
    return () => clearInterval(t);
  }, [status, nonce]);

  // 연결됨 → 끊김으로 바뀌는 순간을 기록
  const prevStatusRef = useRef(status);
  if (prevStatusRef.current !== status) {
    if (prevStatusRef.current === 'connected') lostSinceRef.current = Date.now();
    prevStatusRef.current = status;
  }

  /** '다시 연결' 버튼: 대기 중인 재시도를 기다리지 않고 처음부터 다시 연결 */
  const retry = useCallback(() => {
    lostSinceRef.current = Date.now();
    setStalled(false);
    setNonce((n) => n + 1);
  }, []);

  // 닉네임 변경 시 호스트에 알림
  useEffect(() => {
    const conn = connRef.current;
    if (conn?.open) conn.send({ type: 'hello', nickname, guestId: getGuestId() });
  }, [nickname]);

  const statusRef = useRef(status);
  statusRef.current = status;

  const send = useCallback((action) => {
    const conn = connRef.current;
    if (!conn?.open || statusRef.current !== 'connected') {
      onToastRef.current?.('호스트와 연결되어 있지 않습니다.', 'error');
      return false;
    }
    // 드래그 순서 변경·삭제는 즉시 화면에 반영 (호스트 상태가 곧 덮어씀)
    if (action.type === 'reorder') {
      setRoom((r) => (r ? { ...r, queue: reorderLocal(r.queue, action.activeId, action.overId) } : r));
    }
    if (action.type === 'remove') {
      // 내 곡만 화면에서 먼저 지움 (권한 판단은 호스트가 함)
      setRoom((r) => (r ? { ...r, queue: r.queue.filter((it) => it.id !== action.id || !it.mine) } : r));
    }
    conn.send({ type: 'action', action });
    return true;
  }, []);

  const { state: connState, failReason } = deriveConnState({
    raw: status,
    everConnected: everConnectedRef.current,
    stalled,
  });

  return { connState, failReason, mode, room, send, retry };
}
