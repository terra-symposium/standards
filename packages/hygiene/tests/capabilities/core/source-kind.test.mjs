import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { srcKind } from '../../../dist/capabilities/core/lib/source-kind.js';

// @terra-test-id hygiene.core.source-kind.extensions
test('source parser mode follows JavaScript and TypeScript filename extensions', () => {
	const files = ['src/app.js', 'src/app.mjs', 'src/app.cjs', 'src/app.jsx', 'src/app.ts', 'src/app.mts', 'src/app.cts', 'src/app.tsx', 'src/app.unknown'];
	assert.deepEqual(files.map(srcKind), [
		ts.ScriptKind.JS,
		ts.ScriptKind.JS,
		ts.ScriptKind.JS,
		ts.ScriptKind.JSX,
		ts.ScriptKind.TS,
		ts.ScriptKind.TS,
		ts.ScriptKind.TS,
		ts.ScriptKind.TSX,
		ts.ScriptKind.TS,
	]);
});
