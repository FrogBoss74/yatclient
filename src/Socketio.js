import { io } from 'socket.io-client';

function getServerUrl() {
  if (process.env.REACT_APP_SERVER_URL) {
    return process.env.REACT_APP_SERVER_URL;
  }
  // In local CRA dev (port 3000), connect to the local Node server on port 8000.
  // In production (Render / Railway / etc.), the Node server serves the React build on the same origin.
  if (window.location.port === '3000') {
    return `${window.location.protocol}//${window.location.hostname}:8000`;
  }
  return window.location.origin;
}

const socket = io(getServerUrl(), {
  autoConnect: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 800,
  reconnectionDelayMax: 4000,
});

export default socket;
