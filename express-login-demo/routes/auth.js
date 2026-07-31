const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const pool = require('../db');

const router = express.Router();

const loginValidationRules = [
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .bail()
    .isEmail()
    .withMessage('Must be a valid email address')
    .bail()
    .normalizeEmail(),
  body('password')
    .notEmpty()
    .withMessage('Password is required')
    .bail()
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long'),
];

router.post('/login', loginValidationRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      error: 'Validation failed',
      details: errors.array().map((e) => ({ field: e.path, message: e.msg })),
    });
  }

  const { email, password } = req.body;

  let result;
  try {
    result = await pool.query(
      'SELECT id, email, name, password_hash FROM users WHERE email = $1',
      [email]
    );
  } catch (err) {
    console.error('Database error during login:', err);
    return res.status(503).json({ error: 'Service temporarily unavailable. Please try again later.' });
  }

  const user = result.rows[0];

  // Use a constant response for "user not found" and "wrong password" to avoid
  // leaking which emails are registered.
  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  let passwordMatches;
  try {
    passwordMatches = await bcrypt.compare(password, user.password_hash);
  } catch (err) {
    console.error('bcrypt error during login:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }

  if (!passwordMatches) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET is not configured');
    return res.status(500).json({ error: 'Internal server error' });
  }

  const token = jwt.sign(
    { sub: user.id, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  return res.status(200).json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
    },
  });
});

module.exports = router;
