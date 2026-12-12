'use client';
import { io }     from 'socket.io-client';
import Cookies    from 'js-cookie';

let socket = null;

/** Get (or create) the singleton Socket.io connection. */
export function getSocket() {
  if (socket) return socket;

  const token = Cookies.get('token');
  socket = io(
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:5000',
    {
      auth:         { token },
      autoConnect:  false,
      reconnectionAttempts: 5,
      reconnectionDelay:    2000,
    }
  );

  socket.on('connect_error', (err) => {
    console.warn('[Socket.io] Connection error:', err.message);
  });

  return socket;
}

/** Connect and join a specific job room for live updates. */
export function joinJobRoom(jobId, handlers = {}) {
  const s = getSocket();

  // Attach event handlers passed in by caller
  const events = [
    'job:status', 'job:started', 'job:progress', 'job:log',
    'job:maps_done', 'job:lead_preview', 'job:complete',
    'job:failed', 'job:cancelled', 'job:error',
  ];

  for (const event of events) {
    if (handlers[event]) s.on(event, handlers[event]);
  }

  const joinRoom = () => s.emit('job:join', { jobId });
  s.on('connect', joinRoom);
  if (s.connected) {
    joinRoom();
  } else {
    s.connect();
  }

  return () => {
    // Cleanup: leave room and remove handlers
    s.off('connect', joinRoom);
    if (s.connected) s.emit('job:leave', { jobId });
    for (const event of events) {
      if (handlers[event]) s.off(event, handlers[event]);
    }
  };
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
