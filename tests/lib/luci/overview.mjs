import assert from 'node:assert/strict';
import { createLoader } from './loader.mjs';
import { createDom, text } from './dom.mjs';
import { uci } from './uci.mjs';

export async function overview(overrides = {}, writable = true) {
	const { elements, E, document, dom } = createDom();
	const state = {
		status: {
			etcmd: 'etcmd', core_enabled: true, core_installed: true, core_running: false, core_version: 'unknown',
			web_enabled: false, web_installed: true, web_running: false, web_version: '2.7.0',
			easytierbin: '/usr/bin/easytier-core', webbin: '/usr/bin/easytier-web', ...overrides
		},
		network: { available: true, interface: 'tun0', rx_bytes: '0', tx_bytes: '12' },
		document, notifications: [], actions: [], management: [], changes: [],
		saved: {}, uploads: 0, response: { size: 12 }, reads: 0, peerReads: 0,
		updateStatus: () => ({ state: 'idle' })
	};
	const load = createLoader({
		_: s => s === 'Database files removed' ? '数据库文件已删除' : s,
		E, document, dom,
		L: {
			env: { sessionid: 'test-session', cgi_base: '/cgi-bin' }, url: s => s, resource: s => s, hasViewPermission: () => writable,
			resolveDefault: (p, fallback) => p.catch(() => fallback)
		},
		window: {
			setTimeout: fn => fn(),
			confirm: prompt => state.confirm?.(prompt) ?? false
		},
		poll: { add: fn => { state.poll = fn; } },
		ui: {
			addNotification(title, el, level) { state.notifications.push({ level, message: text(el) }); },
			changes: { init() { state.indicator = true; } }
		},
		uci: {
			...uci,
			get(pkg, sid) {
				assert.equal(pkg, 'easytier');
				assert.equal(sid, 'main');
				return null;
			},
			set(pkg, sid, key, value) {
				assert.equal(pkg, 'easytier');
				assert.equal(sid, 'main');
				state.saved[key] = value;
			},
			save: async () => { state.staged = true; }, changes: async () => ({ easytier: state.changes }),
			apply() { state.applied = true; }
		},
		fs: {
			async exec(path, args) {
				if (path === '/etc/init.d/easytier') {
					state.actions.push(...args);
					return state.service?.() || { code: 0 };
				}
				if (path === '/usr/libexec/easytier/manage') {
					state.management.push([...args]);
					return state.reply || { code: 0, stdout: JSON.stringify({ success: true, message: 'done' }) };
				}
				assert.equal(path, '/usr/libexec/easytier/rpc');
				if (args[0] === 'conninfo') {
					assert.deepEqual([...args], ['conninfo', 'peer', 'json']);
					state.peerReads++;
					return { code: 0, stdout: JSON.stringify(await state.queryPeers()) };
				}
				if (args[0] === 'update-status') {
					assert.deepEqual([...args], ['update-status']);
					return { code: 0, stdout: JSON.stringify(await state.updateStatus()) };
				}
				let data;
				if (args[0] === 'status') {
					assert.deepEqual([...args], ['status']);
					state.reads++;
					data = state.readStatus ? await state.readStatus() : state.status;
				}
				else {
					assert.deepEqual([...args], ['netinfo']);
					data = state.network;
				}
				return data ? { code: 0, stdout: JSON.stringify(data) } : { code: 1 };
			}
		},
		FormData: class {
			fields = [];
			append(...args) { this.fields.push(args); }
		},
		XMLHttpRequest: class {
			upload = {};
			open(...args) { this.openArgs = args; }
			send(body) {
				state.uploads++;
				state.request = this;
				state.body = body;
				state.duringUpload?.(this);
				this.status = state.httpStatus ?? 200;
				this.response = state.response;
				this[state.uploadEvent ?? 'onload']();
			}
		}
	});
	const page = state.page = load('view/easytier/status');
	state.common = load('easytier/common');
	const data = await page.load();
	assert.deepEqual(data[1], ['easytier']);
	page.render(data);
	state.refs = {
		...page.refs,
		corePath: elements.find(el => el.attrs.id === 'et-core-path'),
		webPath: elements.find(el => el.attrs.id === 'et-web-path'),
		update: elements.find(el => el.attrs.class === 'et-update'),
		source: elements.find(el => el.attrs.id === 'et-update-source'),
		proxy: elements.find(el => el.attrs.id === 'et-update-proxy'),
		proxyError: elements.find(el => el.attrs.id === 'et-update-proxy-error'),
		proxyHelp: elements.find(el => el.attrs.id === 'et-update-proxy-help'),
		check: elements.find(el => text(el) === 'Check for Updates'),
		installUpdate: elements.find(el => text(el) === 'Install Core and CLI'),
		targets: elements.find(el => el.attrs.class === 'et-targets'),
		file: elements.find(el => el.attrs.type === 'file'),
		progress: elements.find(el => el.tag === 'progress'),
		save: elements.find(el => text(el) === 'Save Binary Paths'),
		install: elements.find(el => text(el) === 'Upload and Install'),
		message: elements.find(el => el.tag === 'p' && text(el).startsWith('Select an official'))
	};
	state.select = (name = 'easytier-core', size = 12) => {
		state.refs.file.files = [{ name, size }];
		state.refs.file.change();
	};
	return state;
}
