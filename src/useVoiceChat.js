import { useCallback, useEffect, useRef, useState } from 'react';

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export default function useVoiceChat(socket, inRoom) {
  const [inVoice, setInVoice] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voicePeerIds, setVoicePeerIds] = useState([]);
  const [voiceError, setVoiceError] = useState('');

  const localStreamRef = useRef(null);
  const peersRef = useRef(new Map()); // socketId -> RTCPeerConnection
  const audioElsRef = useRef(new Map()); // socketId -> HTMLAudioElement
  const inVoiceRef = useRef(false);

  const cleanupPeer = useCallback((peerId) => {
    const pc = peersRef.current.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // ignore
      }
      peersRef.current.delete(peerId);
    }
    const audioEl = audioElsRef.current.get(peerId);
    if (audioEl) {
      audioEl.srcObject = null;
      audioEl.remove();
      audioElsRef.current.delete(peerId);
    }
  }, []);

  const createPeerConnection = useCallback(
    (peerId) => {
      if (peersRef.current.has(peerId)) {
        return peersRef.current.get(peerId);
      }

      const pc = new RTCPeerConnection(RTC_CONFIG);
      peersRef.current.set(peerId, pc);

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('voice:ice', {
            targetId: peerId,
            candidate: event.candidate,
          });
        }
      };

      pc.ontrack = (event) => {
        const [stream] = event.streams;
        if (!stream) return;
        let audioEl = audioElsRef.current.get(peerId);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.autoplay = true;
          audioEl.playsInline = true;
          audioEl.style.display = 'none';
          document.body.appendChild(audioEl);
          audioElsRef.current.set(peerId, audioEl);
        }
        audioEl.srcObject = stream;
        audioEl.play().catch(() => {});
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          cleanupPeer(peerId);
        }
      };

      return pc;
    },
    [socket, cleanupPeer]
  );

  const leaveVoice = useCallback(() => {
    inVoiceRef.current = false;
    setInVoice(false);
    setMuted(false);

    for (const peerId of Array.from(peersRef.current.keys())) {
      cleanupPeer(peerId);
    }

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }

    socket.emit('voice:leave');
  }, [socket, cleanupPeer]);

  const joinVoice = useCallback(async () => {
    setVoiceError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setVoiceError(
        'Audio chat requires microphone access over HTTPS or localhost.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      localStreamRef.current = stream;
      inVoiceRef.current = true;
      setInVoice(true);
      setMuted(false);

      socket.emit('voice:join', {}, async (res) => {
        if (!res || !res.ok) {
          setVoiceError(res?.error || 'Could not join voice chat.');
          leaveVoice();
          return;
        }

        // Initiate WebRTC offer to every peer already in voice chat
        const peers = res.peers || [];
        for (const peerId of peers) {
          try {
            const pc = createPeerConnection(peerId);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('voice:offer', { targetId: peerId, sdp: offer });
          } catch (err) {
            console.error('Voice offer failed:', err);
          }
        }
      });
    } catch (err) {
      setVoiceError(
        err?.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access in your browser to use voice chat.'
          : 'Could not access microphone.'
      );
    }
  }, [socket, createPeerConnection, leaveVoice]);

  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;
    const nextMuted = !muted;
    for (const track of localStreamRef.current.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setMuted(nextMuted);
  }, [muted]);

  // Listen to WebRTC signaling events from server
  useEffect(() => {
    const onVoicePeers = ({ peerIds }) => {
      setVoicePeerIds(peerIds || []);
    };

    const onVoiceOffer = async ({ fromId, sdp }) => {
      if (!inVoiceRef.current) return;
      try {
        const pc = createPeerConnection(fromId);
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('voice:answer', { targetId: fromId, sdp: answer });
      } catch (err) {
        console.error('Error handling voice offer:', err);
      }
    };

    const onVoiceAnswer = async ({ fromId, sdp }) => {
      const pc = peersRef.current.get(fromId);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      } catch (err) {
        console.error('Error handling voice answer:', err);
      }
    };

    const onVoiceIce = async ({ fromId, candidate }) => {
      const pc = peersRef.current.get(fromId);
      if (!pc || !candidate) return;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error('Error adding ICE candidate:', err);
      }
    };

    const onPeerLeft = ({ socketId }) => {
      cleanupPeer(socketId);
    };

    socket.on('voice:peers', onVoicePeers);
    socket.on('voice:offer', onVoiceOffer);
    socket.on('voice:answer', onVoiceAnswer);
    socket.on('voice:ice', onVoiceIce);
    socket.on('voice:peerLeft', onPeerLeft);

    return () => {
      socket.off('voice:peers', onVoicePeers);
      socket.off('voice:offer', onVoiceOffer);
      socket.off('voice:answer', onVoiceAnswer);
      socket.off('voice:ice', onVoiceIce);
      socket.off('voice:peerLeft', onPeerLeft);
    };
  }, [socket, createPeerConnection, cleanupPeer]);

  // Leave voice automatically if user leaves the room
  useEffect(() => {
    if (!inRoom && inVoiceRef.current) {
      leaveVoice();
    }
    if (!inRoom) {
      setVoicePeerIds([]);
    }
  }, [inRoom, leaveVoice]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (inVoiceRef.current) {
        leaveVoice();
      }
    };
  }, [leaveVoice]);

  return {
    inVoice,
    muted,
    voicePeerIds,
    voiceError,
    joinVoice,
    leaveVoice,
    toggleMute,
  };
}
