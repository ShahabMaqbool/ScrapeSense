'use strict';
/**
 * Socket.io Server Setup
 * Handles real-time job progress updates to authenticated clients.
 *
 * Room naming: "job:{jobId}"
 * Client joins room after creating or opening a job.
 */

const { Server } = require('socket.io');
const jwt        = require('jsonwebtoken');
const pool       = require('./config/db');
require('dotenv').config();

let io = null;

/**
 * Attach Socket.io to an existing HTTP server.
 * Returns the io instance so controllers can emit events.
 */
function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin:      process.env.FRONTEND_URL || 'http://localhost:3000',
      credentials: true,
      methods:     ['GET', 'POST'],
    },
  });

  // ── Auth middleware ─────────────────────────────────────
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token
        || socket.handshake.headers?.authorization?.replace('Bearer ', '');

      if (!token) return next(new Error('No token provided'));

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      const { rows } = await pool.query(
        'SELECT id, email, role FROM users WHERE id = $1 AND account_status = $2',
        [decoded.id, 'active']
      );

      if (rows.length === 0) return next(new Error('User not found'));

      socket.user = rows[0];
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  // ── Connection handler ──────────────────────────────────
  io.on('connection', (socket) => {
    console.log(`[Socket.io] User ${socket.user.id} connected (${socket.id})`);

    // Client joins a job room to receive that job's updates
    socket.on('job:join', async ({ jobId }) => {
      if (!jobId) return;

      // Verify this job belongs to the user
      const { rows } = await pool.query(
        'SELECT id, status FROM scraping_jobs WHERE id = $1 AND user_id = $2',
        [jobId, socket.user.id]
      );

      if (rows.length === 0) {
        socket.emit('job:error', { message: 'Job not found or access denied.' });
        return;
      }

      const room = `job:${jobId}`;
      socket.join(room);
      console.log(`[Socket.io] User ${socket.user.id} joined ${room}`);

      // Send current job status immediately
      socket.emit('job:status', { jobId, status: rows[0].status });
    });

    socket.on('job:leave', ({ jobId }) => {
      socket.leave(`job:${jobId}`);
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.io] User ${socket.user?.id} disconnected`);
    });
  });

  return io;
}

function getIO() {
  return io;
}

module.exports = { initSocket, getIO };
