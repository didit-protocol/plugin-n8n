import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = resolve(__dirname, '../scripts/npm-publish.sh');
const workflow = resolve(__dirname, '../.github/workflows/publish.yml');

describe('npm publish', () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'npm-publish-'));
		// Stands in for npm: prints the arguments it receives, one per line, and publishes nothing.
		writeFileSync(join(dir, 'npm'), '#!/bin/sh\nprintf "%s\\n" "$@"\nexit "${NPM_EXIT:-0}"\n');
		chmodSync(join(dir, 'npm'), 0o755);
	});

	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	function publish(version: string, npmExit = 0) {
		writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'example', version }));
		const result = spawnSync(script, {
			cwd: dir,
			encoding: 'utf8',
			env: {
				...process.env,
				PATH: `${dir}${delimiter}${process.env.PATH}`,
				NPM_EXIT: String(npmExit),
			},
		});
		return { status: result.status, args: result.stdout.trim().split('\n') };
	}

	it.each(['0.2.0-beta.1', '1.0.0-0', '1.0.0-rc.1+build.5'])(
		'sends the prerelease %s to the "next" dist-tag',
		(version) => {
			expect(publish(version)).toEqual({
				status: 0,
				args: ['publish', '--provenance', '--access', 'public', '--tag', 'next'],
			});
		},
	);

	it.each(['0.2.0', '1.0.0+build-5'])('keeps the default dist-tag for the stable %s', (version) => {
		expect(publish(version)).toEqual({
			status: 0,
			args: ['publish', '--provenance', '--access', 'public'],
		});
	});

	it('fails when npm fails', () => {
		expect(publish('0.2.0', 7).status).toBe(7);
	});

	it('is what the publish workflow runs', () => {
		const commands = readFileSync(workflow, 'utf8')
			.split('\n')
			.filter((line) => !line.trimStart().startsWith('#'));
		expect(commands.filter((line) => line.includes('run: ./scripts/npm-publish.sh'))).toHaveLength(1);
		expect(commands.filter((line) => /\bnpm publish\b/.test(line))).toEqual([]);
	});
});
