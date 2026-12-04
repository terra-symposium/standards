/**
 * apps/hygiene/tests/auth.test.ts
 * Checks dashboard session cookies and authentication helpers.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { cookieSecurityAttr, sessionCookie } from '../src/lib/server/auth.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// COOKIE SECURITY BY ORIGIN
test('local loopback sign-in cookies work over the HTTP development server', () => {
	assert.equal(cookieSecurityAttr('http://127.0.0.1:8888'), '');
	assert.equal(cookieSecurityAttr('http://[::1]:8888'), '');
	assert.equal(sessionCookie('token', 60, 'http://127.0.0.1:8888').includes('; Secure'), false);
});
test('hosted and non-loopback origins always use secure cookies', () => {
	assert.equal(cookieSecurityAttr('https://standards-hygiene.netlify.app'), '; Secure');
	assert.equal(cookieSecurityAttr('http://192.168.1.5:8888'), '; Secure');
	assert.equal(sessionCookie('token', 60, 'https://standards-hygiene.netlify.app').includes('; Secure'), true);
});
