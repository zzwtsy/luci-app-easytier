import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from '../lib/luci/loader.mjs';

test('installed versions are compared numerically and unknown outputs disable versioned options', () => {
	const { versionAtLeast } = loadModule('easytier/settings');
	for (const text of ['2.7.2', 'v2.7.10', 'easytier-core 2.7.2-2d5d1c9e-20261223'])
		assert.equal(versionAtLeast({ core_version: text }, 'core', '2.7.2'), true, text);
	for (const text of ['easytier-web-embed 2.8.0+local', 'easytier-web v3.0.0'])
		assert.equal(versionAtLeast({ web_version: text }, 'web', '2.7.2'), true, text);
	for (const text of [null, undefined, 3, '2.7', 'unknown', '2.6.123', '2.7.1', 'error 3.0.0', '2.8.0.1', '2.7.2 malformed', 'easytier-web 2.7.2'])
		assert.equal(versionAtLeast({ core_version: text }, 'core', '2.7.2'), false, text);
});

test('service addresses accept canonical IPs and DNS names with an optional or required port', () => {
	const { validHostPort } = loadModule('easytier/settings', { window: { URL } });
	for (const host of ['router', 'et.example.org', '192.0.2.1', '[::1]', '[2001:db8::1]']) {
		assert.equal(validHostPort(host), true, host);
		assert.equal(validHostPort(host, true), false, host);
		assert.equal(validHostPort(host + ':65535', true), true, host);
	}
	for (const host of [undefined, '', '::1', '[:::1]', '[::1', 'bad host', 'host\n', 'host/abc', 'user@host', '015.0.0.1',
		'255.0.0.256', 'local.-test', 'example..com', 'test-', 'x'.repeat(64), 'host:0', 'host:1.5', 'host:65536'])
		assert.equal(validHostPort(host), false, host);
});

test('settings tabs follow the active LuCI pane and keyboard navigation skips hidden modes', async () => {
	const settings = loadModule('easytier/settings', {
		_: text => text, L: { resource: path => path }, E() {}
	});
	let focused;
	const tabs = ['general', 'listeners', 'network'].map(name => {
		const pane = { dataset: { tab: name }, addEventListener(event, handler) { this[event] = handler; }, querySelectorAll: () => [] };
		const link = {
			setAttribute(key, value) { this[key] = value; },
			removeAttribute(key) { delete this[key]; },
			focus() { focused = this; },
			click() { pane['cbi-tab-active']({ currentTarget: pane }); }
		};
		return { pane, link, dataset: pane.dataset, style: {}, querySelector: () => link };
	});
	const menu = {
		classList: { contains: name => name === 'cbi-tabmenu' },
		querySelectorAll: () => tabs,
		addEventListener(event, handler) { this[event] = handler; }
	};
	for (const { pane } of tabs)
		pane.parentNode = { previousElementSibling: menu };
	const root = {
		classList: { add() {} }, appendChild() {}, addEventListener() {},
		querySelectorAll: () => tabs.map(tab => tab.pane)
	};
	const section = { render: () => root };
	settings.prepare(section);
	await section.render();
	tabs[0].link.click();
	tabs[1].style.display = 'none';
	function navigate(from, key, to) {
		let prevented = false;
		menu.keydown({ currentTarget: menu, target: tabs[from].link, key, preventDefault() { prevented = true; } });
		assert.equal(prevented, true);
		assert.equal(focused, tabs[to].link);
		assert.deepEqual(tabs.filter(tab => tab.link['aria-current']).map(tab => tab.dataset.tab), [tabs[to].dataset.tab]);
	}
	navigate(0, 'ArrowRight', 2);
	navigate(2, 'ArrowRight', 0);
	navigate(0, 'ArrowLeft', 2);
	navigate(2, 'Home', 0);
	navigate(0, 'End', 2);
	tabs[1].style.display = '';
	navigate(2, 'ArrowLeft', 1);
});

test('field help, validation errors and hidden controls keep accessible descriptions in sync', async () => {
	const settings = loadModule('easytier/settings', {
		_: text => text, L: { resource: path => path }, E: (tag, attrs) => ({ tag, ...attrs })
	});
	const title = { htmlFor: 'widget.cbid.easytier.main.option' };
	const help = {};
	let error;
	const field = {
		id: 'cbi-easytier-main-option', dataset: { name: 'option' },
		querySelector(selector) {
			if (selector === '.cbi-value-title') return title;
			if (selector === '.cbi-value-description') return help;
			if (selector === '.et-error') return error;
			if (selector === '.cbi-value-field') return { appendChild(node) { error = node; } };
			return input;
		}
	};
	const input = {
		id: 'generated-widget-id', classList: { remove() {} }, closest: () => field,
		getAttribute: key => key === 'data-tooltip' ? 'Expected <value>' : null,
		setAttribute(key, value) { this[key] = value; }
	};
	const pane = { addEventListener() {}, querySelectorAll: () => [field] };
	const root = {
		classList: { add() {} }, appendChild() {},
		addEventListener(event, handler) { this[event] = handler; },
		querySelectorAll(selector) {
			if (selector === '[data-tab]') return [pane];
			if (selector.includes('.hidden')) return [input];
			return [];
		}
	};
	const section = { render: () => root, map: { root }, checkDepends() { return true; } };
	settings.prepare(section);
	await section.render();
	assert.ok(title.id && help.id);
	assert.equal(input['aria-labelledby'], title.id);
	assert.equal(input['aria-describedby'], help.id);
	for (const clear of [() => root['validation-success']({ target: input }), () => section.checkDepends()]) {
		root['validation-failure']({ target: input });
		assert.equal(input['aria-invalid'], 'true');
		assert.equal(input['aria-errormessage'], error.id);
		assert.equal(error.role, 'alert');
		assert.equal(error.textContent, 'Expected <value>');
		clear();
		assert.equal(input['aria-invalid'], 'false');
		assert.equal(error.textContent, '');
	}
});

test('mode changes hide empty groups and expand a folded group only for visible errors', () => {
	const settings = loadModule('easytier/settings');
	const group = {
		classList: { toggle(name, hidden) { assert.equal(name, 'hidden'); group.hidden = hidden; } },
		querySelector(selector) {
			assert.match(selector, /\.cbi-value:not\(\.hidden\)/);
			return this.visible && (!selector.includes('invalid') || this.invalid);
		}
	};
	const section = {
		map: { root: { querySelectorAll: selector => selector === '.et-group' ? [group] : [] } },
		checkDepends: (event, count) => event === 'change' && count === 1
	};
	settings.prepare(section);
	for (const [visible, invalid, open] of [[false, true, false], [true, false, false], [true, true, true]]) {
		Object.assign(group, { visible, invalid, open: false });
		assert.equal(section.checkDepends('change', 1), true);
		assert.equal(group.hidden, !visible);
		assert.equal(group.open, open);
	}
});
