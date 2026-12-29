import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from '../lib/luci/loader.mjs';
import { createDom } from '../lib/luci/dom.mjs';

const configPath = '/etc/easytier/config.toml';
const machineIdPath = '/etc/easytier/et_machine_id';

async function editor(options = {}) {
	const state = {
		files: { [configPath]: 'old', [machineIdPath]: 'node-1\n' },
		status: { etcmd: 'config', core_enabled: true, core_installed: true },
		writable: true, confirmed: true, actions: [], messages: [], writes: [], unload: new Set(),
		...options
	};
	const { document, E } = createDom();
	state.document = document;
	const page = loadModule('view/easytier/toml', {
		E, document, L: { resource: path => path, hasViewPermission: () => state.writable, url: path => path },
		window: {
			addEventListener(name, fn) { if (name === 'beforeunload') state.unload.add(fn); },
			removeEventListener(name, fn) { if (name === 'beforeunload') state.unload.delete(fn); }
		},
		ui: { addNotification: (_, content, type) => state.messages.push([String(content.children), type]) },
		fs: {
			async read(path) {
				const value = state.files[path];
				if (value instanceof Error) throw value;
				return value;
			},
			async write(...args) {
				state.writes.push(args);
				if (state.failed) throw new Error('write failed');
			},
			async remove(path) {
				state.writes.push([path]);
				if (state.failed) throw new Error('remove failed');
			}
		},
		uci: { async changes() { return { easytier: state.changes }; } },
		'easytier.common': {
			async read(action) {
				assert.equal(action, 'status');
				if (!state.status) throw new Error('offline');
				return state.status;
			},
			async requestService(action) {
				state.actions.push(action);
				return state.confirmed;
			}
		}
	});
	for (const handler of ['handleSave', 'handleSaveApply', 'handleReset'])
		assert.equal(page[handler], null);

	function controls(element) {
		if (element.attrs.class === 'alert-message error') return { error: element.children.join('') };
		const [input, actions] = element.children;
		const [dirty, restore, save, restart] = actions.children;
		return { input, dirty, restore, save, restart, edit(value) { input.value = value; input.input(); } };
	}
	const [, title, config, machine] = page.render(await page.load()).children;
	state.title = title;
	state.machineTitle = machine.children[0];
	state.configHelp = config.children[1];
	state.machineHelp = machine.children[1];
	state.config = controls(config.children.at(-1));
	state.machine = controls(machine.children.at(-1));
	state.warning = () => config.children[0].children[0].textContent;
	state.link = config.children[0].children[2];
	return state;
}

test('TOML tracks the last saved value and only offers a verified whole-service restart', async () => {
	const p = await editor({ changes: [['set', 'main', 'web_port', '2000']] });
	const { input, dirty, edit, save, restore, restart } = p.config;
	assert.equal(save.disabled, true);
	assert.equal(restart.style.display, 'none');
	edit('new\r\n');
	assert.equal(dirty.textContent, 'Unsaved changes');
	assert.equal(p.unload.size, 1);
	await Promise.all([save.click(), save.click()]);
	assert.deepEqual(p.writes, [[configPath, 'new\n', 384]]);
	assert.equal(dirty.textContent, '');
	assert.equal(p.unload.size, 0);
	assert.deepEqual(p.messages, [['Configuration file saved.', undefined]]);
	assert.match(restart.children, /Core and Web/);
	assert.equal(restart.style.display, '');
	edit('draft');
	await restart.click();
	assert.deepEqual(p.actions, []);
	restore.click();
	assert.equal(input.value, 'new\n');
	assert.equal(p.unload.size, 0);
	p.confirmed = false;
	await restart.click();
	assert.equal(restart.disabled, false);
	p.confirmed = true;
	await Promise.all([restart.click(), restart.click()]);
	assert.deepEqual(p.actions, ['restart', 'restart']);
	assert.equal(restart.style.display, 'none');
	assert.equal(p.messages.length, 1);
});

test('saving a TOML file checks applied settings even after a successful page load', async () => {
	for (const [status, match] of [
		[{ etcmd: 'web' }, /startup method/], [{ etcmd: 'etcmd' }, /startup method/],
		[{ core_enabled: false }, /Enable EasyTier Core/], [{ core_installed: false }, /Overview/],
		[{ etcmd: undefined }, /verify/], [{ core_installed: undefined }, /verify/], [null, /verify/]
	]) {
		const p = await editor();
		p.status = status && { ...p.status, ...status };
		p.config.edit('new');
		await p.config.save.click();
		assert.deepEqual(p.writes, [[configPath, 'new', 384]]);
		assert.match(p.warning(), match);
		assert.match(p.link.href, status?.core_installed === false ? /\/status$/ : /\/config$/);
		assert.equal(p.config.restart.style.display, 'none');
		assert.deepEqual(p.actions, []);
	}
});

test('staged startup changes, a mode switch and lost status block an obsolete restart', async () => {
	for (const change of [
		['set', 'main', 'etcmd', 'web'], ['remove', 'main', 'enabled'], ['remove', 'main'],
		['set', 'main', 'easytierbin', '/opt/core'], ['rename', 'main', 'binary', 'webbin'],
		['set', 'main', 'web_enabled', '1'], 'web', null
	]) {
		const p = await editor();
		p.config.edit('new');
		await p.config.save.click();
		if (Array.isArray(change)) p.changes = [change];
		else p.status = change && { ...p.status, etcmd: change };
		await p.config.restart.click();
		assert.deepEqual(p.actions, []);
		assert.match(p.warning(), Array.isArray(change) ? /pending/ : /startup method|verify/);
		assert.equal(p.config.restart.style.display, 'none');
	}
});

test('applying pending startup changes allows a later save without overwriting a newer draft', async () => {
	const p = await editor({ changes: [['set', 'main', 'etcmd', 'config']] });
	const { edit, input, save, restore, restart } = p.config;
	assert.match(p.warning(), /pending/);
	edit('first');
	await save.click();
	assert.equal(restart.style.display, 'none');
	p.changes = [];
	edit('second');
	const pending = save.click();
	assert.equal(input.readOnly, true);
	edit('third');
	await pending;
	assert.equal(p.warning(), '');
	assert.equal(input.value, 'third');
	assert.equal(restart.style.display, 'none');
	restore.click();
	assert.equal(input.value, 'second');
	assert.equal(restart.style.display, '');
});

test('file read failures disable only that editor while missing and empty files can be created', async () => {
	for (const path of [configPath, machineIdPath]) {
		const p = await editor({ files: { [configPath]: '', [machineIdPath]: '', [path]: new Error('denied') } });
		assert.match((path === configPath ? p.config : p.machine).error, /denied/);
		assert.equal((path === configPath ? p.machine : p.config).input.readOnly, false);
	}
	const p = await editor({ files: {
		[configPath]: Object.assign(new Error(), { name: 'NoDataError' }),
		[machineIdPath]: Object.assign(new Error(), { name: 'NotFoundError' })
	} });
	p.config.edit('new');
	p.machine.edit(' node-2 ');
	await p.config.save.click();
	await p.machine.save.click();
	assert.deepEqual(p.writes, [[configPath, 'new', 384], [machineIdPath, 'node-2\n', 384]]);
	assert.equal(p.machine.input.value, 'node-2');
});

test('failed writes keep drafts and failed Machine ID removal keeps its previous saved value', async () => {
	const p = await editor({ failed: true });
	for (const field of [p.config, p.machine]) {
		field.edit('draft');
		await field.save.click();
		assert.deepEqual(p.messages.at(-1), ['write failed', 'error']);
		assert.equal(field.input.value, 'draft');
		assert.equal(field.save.disabled, false);
	}
	p.machine.edit('');
	await p.machine.save.click();
	assert.deepEqual(p.messages.at(-1), ['remove failed', 'error']);
	p.machine.restore.click();
	assert.equal(p.machine.input.value, 'node-1');
	assert.equal(p.unload.size, 1);
	p.failed = false;
	p.machine.edit(' ');
	await p.machine.save.click();
	assert.deepEqual(p.writes.at(-1), [machineIdPath]);
	assert.match(p.messages.at(-1)[0], /Machine ID removed/);
});

test('invalid Machine IDs and read-only sessions never write files', async () => {
	const p = await editor();
	for (const value of ['bad/id', 'a'.repeat(129)]) {
		p.machine.edit(value);
		await p.machine.save.click();
		assert.equal(p.messages.at(-1)[1], 'error');
	}
	assert.deepEqual(p.writes, []);
	const guest = await editor({ writable: false });
	for (const field of [guest.config, guest.machine]) {
		assert.equal(field.input.readOnly, true);
		field.edit('draft');
		assert.equal(field.save.disabled, true);
		await field.save.click();
	}
	assert.deepEqual(guest.writes, []);
});

test('each file editor has its own accessible name, help and restore focus target', async () => {
	const p = await editor();
	for (const [control, title, help] of [[p.config, p.title, p.configHelp], [p.machine, p.machineTitle, p.machineHelp]]) {
		assert.ok(title.attrs.id && help.attrs.id);
		assert.equal(control.input.attrs['aria-labelledby'], title.attrs.id);
		assert.equal(control.input.attrs['aria-describedby'], help.attrs.id);
		control.edit('draft');
		control.restore.click();
		assert.equal(p.document.activeElement, control.input);
	}
	assert.notEqual(p.title.attrs.id, p.machineTitle.attrs.id);
});
