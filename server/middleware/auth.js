import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { sql } from '../db.js';

dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function querySessionWithRetry(sessionToken, attempts = 3) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await sql`SELECT id, last_active FROM user_sessions WHERE session_token = ${sessionToken}`;
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) await delay(250 * (i + 1));
    }
  }
  throw lastError;
}

export async function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
  } catch (error) {
    return res.status(403).json({ error: 'Invalid or expired token' });
  }

  try {
    // If the token has a sessionId, verify it exists in the database
    if (decoded.sessionId) {
      const sessions = await querySessionWithRetry(decoded.sessionId);
      if (sessions.length === 0) {
        return res.status(401).json({ error: 'Session expired or logged in from another device' });
      }

      // Keep last_active updated without failing an already-verified request on transient DB blips
      const lastActive = sessions[0].last_active ? new Date(sessions[0].last_active).getTime() : 0;
      if (Date.now() - lastActive > 20000) {
        sql`UPDATE user_sessions SET last_active = NOW() WHERE session_token = ${decoded.sessionId}`
          .catch(err => console.error('Session last_active update error:', err.message));
      }
    }
  } catch (error) {
    console.error('Session verification error:', error);
    return res.status(500).json({ error: 'Authentication verification failed. Please try again.' });
  }

  next();
}

// For pages that also work signed out: sets req.user when the session is valid and
// otherwise carries on as a visitor.
export async function optionalAuth(req, res, next) {
  req.user = null;
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return next();

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return next();
  }

  try {
    if (decoded.sessionId) {
      const sessions = await querySessionWithRetry(decoded.sessionId);
      if (sessions.length === 0) return next();
    }
    req.user = decoded;
  } catch (error) {
    console.error('Session verification error:', error);
    return res.status(500).json({ error: 'Authentication verification failed. Please try again.' });
  }

  next();
}

export function authenticateManagement(req, res, next) {
  if (!req.user || req.user.role !== 'management') {
    return res.status(403).json({ error: 'Access denied. Management role required.' });
  }
  next();
}

export function authenticateAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admin role required.' });
  }
  next();
}

// Allows either admin or management roles
export function authenticateAdminOrManagement(req, res, next) {
  if (!req.user || (req.user.role !== 'management' && req.user.role !== 'admin')) {
    return res.status(403).json({ error: 'Access denied. Admin or Management role required.' });
  }
  next();
}
