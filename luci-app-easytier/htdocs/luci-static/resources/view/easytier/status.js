'use strict';
'require view';
'require dom';
'require poll';
'require uci';
'require easytier.common as easytier';
'require easytier.peers as peerData';
'require easytier.program as programManager';

function readOverview() {
	// 接口与服务状态独立刷新，任一查询失败都不能让另一部分不可用。
	return Promise.all(['status', 'netinfo'].map(function(action) {
		return L.resolveDefault(easytier.read(action), null);
	}));
}

function metric(title, value) {
	return E('div', {}, [E('dt', {}, title), E('dd', {}, value)]);
}

function formatBytes(bytes) {
	if (bytes == null || !/^\d+$/.test(bytes))
		return '—';
	var value = Number(bytes), units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'];
	var unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return value.toFixed(unit ? 1 : 0) + ' ' + units[unit];
}

function addresses(raw) {
	// ip -o 在不同系统上会保留接口名、scope 及有效期等附加信息。
	var matches = String(raw || '').matchAll(/\binet6?\s+(\S+)/g);
	return Array.from(matches, function(match) { return match[1]; }).join('\n') || raw || '—';
}

function peerList(rows) {
	var items = [E('tr', {}, [_('Node'), _('Virtual IP'), _('Connection'), _('Latency')].map(function(label) {
		return E('th', { scope: 'col' }, label);
	}))];
	rows.slice(0, 5).forEach(function(row) {
		var peer = peerData.peerSummary(row);
		items.push(E('tr', {}, [peer.name, peer.ip, peer.connection, peer.latency].map(function(value) {
			return E('td', {}, [value]);
		})));
	});
	return E('div', { class: 'et-scroll', role: 'region', tabindex: 0, 'aria-label': _('Peer Connections') },
		E('table', { 'aria-label': _('Remote Peers') }, items));
}

// 保留链接节点，避免轮询更新版本或内存时中断键盘操作。
function component(program) {
	return E('div', { class: 'et-component' }, [
		E('div', { class: 'et-component-info' }),
		E('a', { click: function(ev) {
			if (ev.currentTarget.hash === '#easytier-program')
				program.open = true;
		} })
	]);
}

function updateComponent(element, status, key) {
	var running = status[key + '_running'];
	var enabled = status[key + '_enabled'];
	var installed = status[key + '_installed'];
	var version = status[key + '_version'];
	var memory = status[key + '_memory'];
	var known = status.etcmd && typeof running === 'boolean' && typeof enabled === 'boolean' && typeof installed === 'boolean';
	var text = _('Unknown');
	if (running)
		text = _('Running');
	else if (known && !installed)
		text = _('Not installed');
	else if (known)
		text = enabled ? _('Stopped') : _('Disabled');
	var badge = E('span', { class: 'label' }, text);
	if (running)
		badge.classList.add('success');
	else if (enabled)
		badge.classList.add('warning');
	var info = [badge];
	// 运行中的组件也可能已被停用，重启后就不会启动。
	if (known && (running && !enabled || !running && !installed))
		info.push(E('span', {}, enabled ? _('Enabled') : _('Disabled')));
	if (running || installed)
		info.push(E('span', {}, [version && version !== 'unknown' ? version : _('Version unknown')]));
	if (running && memory && memory !== '-')
		info.push(E('span', {}, [_('Memory'), ' · ', memory]));
	if (running && installed === false)
		info.push(E('span', {}, _('Check the configured binary path.')));
	dom.content(element.firstElementChild, info);
	var link = element.lastElementChild;
	link.hidden = !known;
	if (!known) {
		link.removeAttribute('href');
		link.textContent = '';
		return;
	}
	if (!installed) {
		link.href = '#easytier-program';
		link.textContent = _('Go to Program Management');
	}
	else if (!running && enabled) {
		link.href = L.url('admin/vpn/easytier/diagnostics') + '#log';
		link.textContent = _('Open Diagnostics');
	}
	else {
		link.href = L.url('admin/vpn/easytier/' + (key === 'web' ? 'web' : 'config'));
		link.textContent = _('Open Settings');
	}
	link.setAttribute('aria-label', _('%s · %s').format(link.textContent, key === 'web' ? _('EasyTier Web') : _('EasyTier Core')));
}

// 轮询状态未变时避免重复播报。
function announce(element, message) {
	if (element.textContent !== message)
		element.textContent = message;
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		return Promise.all([readOverview(), L.resolveDefault(uci.load('easytier'), null)]);
	},
	render: function(data) {
		var self = this;
		var sections = data[1] && uci.sections('easytier', 'easytier');
		var sid = sections && sections.length ? sections[0]['.name'] : null;
		this.writable = L.hasViewPermission();
		this.generation = 0;
		this.programChecked = this.peersRequested = this.loadingPeers = false;
		this.program = programManager.create(sid, {
			run: this.run.bind(this),
			refresh: this.refresh.bind(this),
			updateStatus: this.updateStatus.bind(this)
		});
		var program = this.program.element;
		var refs = this.refs = {
			core: component(program), web: component(program), program: program,
			mode: E('span'), peerCount: E('span'), peers: E('div', { role: 'status' }),
			rx: E('span'), tx: E('span'), peerUpdated: E('span'),
			notice: E('p', { role: 'status' }),
			ifaceName: E('span'), ifaceAddresses: E('span', { class: 'et-addresses' }), ifaceRaw: E('span', { class: 'et-addresses' }), ifaceMtu: E('span'),
			ifaceRx: E('span'), ifaceTx: E('span')
		};

		function button(title, style, handler) {
			return E('button', {
				class: 'btn cbi-button ' + style,
				click: function(ev) { return self.run(ev.currentTarget, handler); }
			}, title);
		}
		refs.start = button(_('Start'), 'cbi-button-positive', function() { return self.runAction('start'); });
		refs.stop = button(_('Stop'), 'cbi-button-negative', function() { return self.runAction('stop'); });
		refs.restart = button(_('Restart'), 'cbi-button-action', function() { return self.runAction('restart'); });
		refs.refresh = button(_('Refresh'), '', function() { return self.refresh(); });
		refs.loadPeers = E('button', {
			class: 'btn cbi-button', click: function() { return self.loadPeers(); }
		}, _('Load Peers'));

		var page = E('div', { class: 'cbi-map et-overview' }, [
			E('link', { rel: 'stylesheet', href: L.resource('easytier/easytier.css') }),
			E('div', { class: 'et-heading' }, [E('h2', {}, _('EasyTier Overview')), refs.refresh]),
			E('div', { class: 'cbi-section' }, [
				E('div', { class: 'et-heading' }, [
					E('h3', { id: 'easytier-services', tabindex: -1 }, _('Service Status')),
					E('span', {}, [_('Startup Method'), ' · ', refs.mode])
				]),
				E('div', { class: 'et-service' }, [E('strong', {}, _('EasyTier Core')), refs.core]),
				E('div', { class: 'et-service' }, [E('strong', {}, _('EasyTier Web')), refs.web]),
				E('div', { class: 'et-actions' }, [refs.start, refs.restart, refs.stop, refs.notice])
			]),
			E('div', { class: 'cbi-section' }, [
				E('h3', {}, _('Network Status')),
				E('dl', { class: 'et-metrics' }, [
					metric(_('Virtual IP'), refs.ifaceAddresses),
					metric(_('Remote Peers'), refs.peerCount),
					metric(_('Received'), refs.rx),
					metric(_('Sent'), refs.tx)
				]),
				E('div', { class: 'et-heading' }, [
					E('h4', {}, _('Peer Connections')),
					E('a', { href: L.url('admin/vpn/easytier/diagnostics') + '#peer' }, _('View All Peers'))
				]),
				refs.peers,
				E('div', { class: 'et-actions' }, [refs.loadPeers, refs.peerUpdated])
			]),
			E('details', { class: 'cbi-section' }, [
				E('summary', {}, _('TUN Interface')),
				E('dl', { class: 'et-metrics' }, [
					metric(_('Interface'), refs.ifaceName), metric(_('MTU'), refs.ifaceMtu),
					metric(_('Received Bytes'), refs.ifaceRx), metric(_('Transmitted Bytes'), refs.ifaceTx)
				]),
				refs.ifaceRaw
			]),
			refs.program
		]);

		this.updateStatus(data[0][0]);
		this.updateNetinfo(data[0][1]);
		poll.add(function() {
			if (!document.hidden && !self.busy)
				return self.refresh();
		}, 10);
		return page;
	},
	refresh: async function() {
		var generation = ++this.generation;
		var data = await readOverview();
		if (generation === this.generation) {
			this.updateStatus(data[0]);
			this.updateNetinfo(data[1]);
		}
		return data[0];
	},
	updateStatus: function(status) {
		var refs = this.refs;
		var previous = this.status;
		this.status = status || {};
		var s = this.status;
		updateComponent(refs.core, s, 'core');
		updateComponent(refs.web, s, 'web');
		switch (s.etcmd) {
		case 'etcmd': refs.mode.textContent = _('CLI Arguments'); break;
		case 'config': refs.mode.textContent = _('Configuration File'); break;
		case 'web': refs.mode.textContent = _('Web Console'); break;
		default: refs.mode.textContent = _('Unknown');
		}
		// 只在首次确认缺少所需程序时展开，后续轮询尊重用户的折叠选择。
		if (s.etcmd && !this.programChecked) {
			refs.program.open = s.core_installed === false || (s.web_enabled && s.web_installed === false);
			this.programChecked = true;
		}
		if (!s.core_running || !this.peersRequested || previous.etcmd !== s.etcmd ||
		    previous.interface !== s.interface || previous.easytierbin !== s.easytierbin) {
			this.peersRequested = false;
			refs.peerCount.textContent = '—';
			refs.peerUpdated.textContent = '';
			announce(refs.peers, s.core_running ? '' : s.core_running === false ?
				_('EasyTier Core is not running') : _('Unable to verify the active EasyTier settings.'));
			refs.loadPeers.textContent = _('Load Peers');
		}
		announce(refs.notice, status && status.etcmd
			? _('Service actions affect Core and Web together. Only enabled components are started.')
			: _('Unable to verify the active EasyTier settings.'));
		this.updateControls();
	},
	updateControls: function() {
		var refs = this.refs, s = this.status;
		var running = s.core_running || s.web_running;
		var ready = s.etcmd && typeof s.core_running === 'boolean' && typeof s.web_running === 'boolean' &&
			((s.core_enabled && s.core_installed) || (s.web_enabled && s.web_installed));
		var locked = this.busy || !this.writable;
		refs.start.style.display = !running && ready ? '' : 'none';
		refs.stop.style.display = running ? '' : 'none';
		refs.restart.style.display = running && ready ? '' : 'none';
		refs.start.disabled = refs.stop.disabled = refs.restart.disabled = !!locked;
		refs.refresh.disabled = !!this.busy;
		refs.loadPeers.style.display = s.core_running ? '' : 'none';
		refs.loadPeers.disabled = !!(this.busy || this.loadingPeers || !s.core_running);
		this.program.update(s, locked);
	},
	updateNetinfo: function(network) {
		var refs = this.refs;
		var available = network && network.available !== false;
		refs.ifaceName.textContent = network && network.interface ? network.interface : _('Unknown');
		refs.ifaceAddresses.textContent = available ? addresses(network.addresses) : _('Unavailable');
		refs.ifaceRaw.textContent = available ? network.addresses || '' : '';
		refs.rx.textContent = formatBytes(available ? network.rx_bytes : null);
		refs.tx.textContent = formatBytes(available ? network.tx_bytes : null);
		refs.ifaceMtu.textContent = available ? network.mtu || '—' : '—';
		refs.ifaceRx.textContent = available ? network.rx_bytes || '—' : '—';
		refs.ifaceTx.textContent = available ? network.tx_bytes || '—' : '—';
	},
	// 节点查询会调用 CLI，仅在用户主动请求时执行，不加入十秒轮询。
	loadPeers: async function() {
		var refs = this.refs;
		if (refs.loadPeers.disabled)
			return;
		var focused = document.activeElement === refs.loadPeers;
		this.peersRequested = this.loadingPeers = true;
		this.updateControls();
		refs.peers.textContent = _('Loading…');
		refs.peerCount.textContent = '—';
		refs.peerUpdated.textContent = '';
		try {
			var reply = await easytier.read('conninfo', ['peer', 'json']);
			if (!this.peersRequested)
				return;
			var rows = reply.success !== false && peerData.extractRows(JSON.parse(reply.output), 'peer');
			if (!rows)
				throw new Error();
			var remote = rows.filter(function(row) { return String(row.cost).toLowerCase() !== 'local'; });
			refs.peerCount.textContent = String(remote.length);
			refs.peerUpdated.textContent = _('Last updated: %s').format(new Date().toLocaleTimeString());
			dom.content(refs.peers, remote.length ? peerList(remote) : [_('No remote peers.')]);
		}
		catch (error) {
			if (this.peersRequested)
				refs.peers.textContent = _('Unable to load peers. Open Diagnostics to check the CLI output.');
		}
		finally {
			this.loadingPeers = false;
			if (this.peersRequested)
				refs.loadPeers.textContent = _('Refresh Peers');
			this.updateControls();
			if (focused && document.activeElement === document.body && !refs.loadPeers.disabled)
				refs.loadPeers.focus({ preventScroll: true });
		}
	},
	run: async function(button, handler) {
		if (this.busy || button.disabled)
			return;
		// 使操作前尚未返回的轮询失效，并在操作期间锁定冲突按钮。
		this.generation++;
		var focused = document.activeElement === button;
		this.busy = true;
		button.classList.add('spinning');
		this.updateControls();
		try {
			await handler();
		}
		catch (error) {
			easytier.notify(error.message, 'error');
		}
		finally {
			this.busy = false;
			button.classList.remove('spinning');
			this.updateControls();
			if (focused && document.activeElement === document.body) {
				var target = button;
				if (button.style.display === 'none')
					target = this.refs.start.style.display === '' ? this.refs.start : this.refs.refresh;
				if (target.disabled)
					target = this.refs.program.querySelector('summary');
				target.focus({ preventScroll: true });
			}
		}
	},
	runAction: function(action) {
		this.peersRequested = false;
		return easytier.requestService(action, this.refresh.bind(this));
	}
});
