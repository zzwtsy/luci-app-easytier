'use strict';
'require view';
'require form';
'require uci';
'require easytier.common as easytier';
'require easytier.settings as settings';

function addressPreview(enabled, address, port) {
	if (enabled !== '1')
		return _('Disabled');
	if (!port)
		return _('Set an HTML port to enable the Web page.');
	if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535)
		return _('Unavailable');

	// 只预览明确的监听 IP。通配地址沿用当前 LuCI 主机，不使用 API 主机或服务端口。
	var host = address || '0.0.0.0';
	if (typeof host !== 'string')
		return _('Unavailable');
	if (host.includes(':') && !host.startsWith('['))
		host = '[' + host + ']';
	if (!/^(?:\d{1,3}\.){3}\d{1,3}$|^\[[a-f\d:.]+\]$/i.test(host))
		return _('Unavailable');
	try {
		var url = new window.URL('http://' + host + ':' + port);
		if (host[0] !== '[' && url.hostname !== host)
			return _('Unavailable');
		if (url.hostname === '[::1]' || /^127\./.test(url.hostname))
			return _("The Web page listens only on the router's loopback interface.");
		if (url.hostname === '0.0.0.0' || url.hostname === '[::]') {
			var router = window.location.hostname;
			if (!router || router === 'localhost' || router === '[::1]' || /^127\./.test(router))
				return _('Unavailable');
			if ((url.hostname === '0.0.0.0' && router.includes(':')) ||
				(url.hostname === '[::]' && /^[\d.]+$/.test(router)))
				return _('Unavailable');
			url.hostname = router;
		}
		return url.href;
	}
	catch (error) {
		return _('Unavailable');
	}
}

// 旧版 Web 只显示版本提示，避免保存其他设置时删除新版留下的值。
function versionHint(s, tab, key, title) {
	var hint = s.taboption(tab, form.DummyValue, key, title);
	hint.default = _('Requires EasyTier Web 2.7.2 or later. Existing settings are preserved.');
	return hint;
}

function addEnrollmentAddress(s, hasWeb272) {
	var title = _('Device Enrollment Address');
	if (!hasWeb272) {
		versionHint(s, 'network', '_web_enrollment_version', title);
		return;
	}
	var address = s.taboption('network', form.Value, 'web_config_server_host', title,
		_('Address shown in the device enrollment command. Leave empty to use the API hostname or, if unset, the Web Console hostname. This does not change listen addresses or the API host.'));
	address.placeholder = 'udp://et.example.org:22020';
	address.validate = function(sectionId, value) {
		// 反向代理或端口映射可以使用不同于内部监听的协议和端口。
		if (!value || settings.validHostPort(value.replace(/^(?:udp|tcp|wss?):\/\//i, '')))
			return true;
		return _('Use a hostname, IPv4 or bracketed IPv6 address with an optional port and an optional udp://, tcp://, ws:// or wss:// prefix.');
	};
}

function addListeners(s, hasWeb272) {
	var enabled = s.taboption('general', form.Flag, 'web_enabled', _('Enable EasyTier Web'));
	var protocol = s.taboption('general', form.ListValue, 'web_protocol', _('Protocol'));
	protocol.value('udp', 'UDP');
	protocol.value('tcp', 'TCP');
	protocol.default = 'udp';
	s.taboption('general', form.Value, 'web_port', _('Web Service Port')).datatype = 'port';
	s.taboption('general', form.Value, 'web_api_port', _('API Port')).datatype = 'port';
	var port = s.taboption('general', form.Value, 'web_html_port', _('HTML Port'), _('Leave empty to disable the HTML service.'));
	port.datatype = 'port';
	var preview = s.taboption('general', form.DummyValue, '_web_address', _('Web Console Address Preview'));

	var address = s.taboption('network', form.Value, 'web_html_addr', _('HTML Listen Address'), _('Defaults to 0.0.0.0.'));
	s.taboption('network', form.Value, 'web_api_addr', _('API Listen Address'), _('Defaults to 0.0.0.0.'));
	s.taboption('network', form.Value, 'web_api_host', _('API Host'));
	addEnrollmentAddress(s, hasWeb272);
	s.taboption('network', form.Flag, 'web_fw_web', _('Allow Web Service Through WAN Firewall'));
	s.taboption('network', form.Flag, 'web_fw_api', _('Allow API and HTML Through WAN Firewall'));

	preview.cfgvalue = function(sectionId) {
		return addressPreview(enabled.cfgvalue(sectionId), address.cfgvalue(sectionId), port.cfgvalue(sectionId));
	};
	enabled.onchange = address.onchange = port.onchange = function(ev, sectionId) {
		var field = s.map.findElement('data-field', preview.cbid(sectionId));
		var output = field && field.querySelector('output');
		if (output)
			output.textContent = addressPreview(enabled.formvalue(sectionId), address.formvalue(sectionId), port.formvalue(sectionId));
	};
	return { enabled: enabled, protocol: protocol };
}

function fold(option, master) {
	// 关闭 OIDC 或 Webhook 时保留已保存的值，服务端按当前开关决定是否使用。
	option.depends(master, '1');
	option.retain = true;
	return option;
}

function addAudiences(s, hasWeb272) {
	var title = _('Trusted Extra Audiences');
	if (!hasWeb272) {
		versionHint(s, 'accounts', '_web_audiences_version', title).depends('web_oidc_enabled', '1');
		return;
	}
	var audiences = s.taboption('accounts', form.Value, 'web_oidc_extra_audiences', title,
		_('Only trust additional ID token audiences you need, separated by commas. The token must still include this application’s client ID.'));
	fold(audiences, 'web_oidc_enabled');
	audiences.placeholder = 'project-id,other-client';
	audiences.validate = function(sectionId, value) {
		if (!value)
			return true;
		// Web 按逗号切分后逐项精确匹配，不能替用户去掉空格或改变大小写。
		var valid = value.split(',').every(function(item) {
			return item && item.trim() === item && !/[\t\r\n]/.test(item);
		});
		return (value[0] !== '-' && valid) ||
			_('Use non-empty audiences without surrounding spaces. The list cannot start with a hyphen.');
	};
}

function addAccounts(s, hasWeb272) {
	s.taboption('accounts', form.Flag, 'web_disable_registration', _('Disable Registration'));
	s.taboption('accounts', form.Flag, 'web_allow_auto_create_user', _('Allow Automatic User Creation'));
	s.taboption('accounts', form.Flag, 'web_oidc_enabled', _('Enable OpenID Connect'),
		_('External identity provider sign-in for the Web Console.'));

	function oidc(key, title) {
		return fold(s.taboption('accounts', form.Value, key, title), 'web_oidc_enabled');
	}
	oidc('web_oidc_issuer_url', _('Issuer URL'));
	oidc('web_oidc_client_id', _('Client ID'));
	oidc('web_oidc_client_secret', _('Client Secret')).password = true;
	oidc('web_oidc_redirect_url', _('Redirect URL'));
	oidc('web_oidc_username_claim', _('Username Claim'));
	oidc('web_oidc_scopes', _('Scopes'));
	addAudiences(s, hasWeb272);
	oidc('web_oidc_frontend_base_url', _('Frontend Base URL'));
	fold(s.taboption('accounts', form.Flag, 'web_oidc_disable_pkce', _('Disable PKCE')), 'web_oidc_enabled');
}

function addGateway(s, listeners) {
	var gateway = s.taboption('gateway', form.Value, 'web_gateway_peer_url', _('Gateway Peer URL'),
		_('Peer URL used by this Web instance as a gateway. Its scheme must match the service protocol. Requires central network mode without a webhook.'));
	s.taboption('gateway', form.Flag, 'web_gateway_relay_data', _('Gateway Relay Data'),
		_('Allow this Web gateway to relay data traffic.'));
	s.taboption('gateway', form.Value, 'web_heartbeat_min_response_ms', _('Heartbeat Minimum Response Time (ms)'),
		_('Minimum heartbeat response delay. The default is 3500 ms.')).datatype = 'uinteger';
	s.taboption('gateway', form.Value, 'web_heartbeat_timeout_ms', _('Heartbeat Timeout (ms)'),
		_('Time before a silent client is marked offline. The default is 15000 ms.')).datatype = 'uinteger';

	var webhookEnabled = s.taboption('gateway', form.Flag, 'web_webhook_enabled', _('Enable Webhook'),
		_('Event notifications and trusted access between services.'));
	function webhook(key, title) {
		return fold(s.taboption('gateway', form.Value, key, title), 'web_webhook_enabled');
	}
	webhook('web_webhook_url', _('Webhook URL'));
	webhook('web_webhook_secret', _('Webhook Secret')).password = true;
	webhook('web_internal_auth_token', _('Internal Authentication Token')).password = true;
	webhook('web_web_instance_id', _('Instance ID'));
	webhook('web_web_instance_api_base_url', _('Instance API Base URL'));

	// LuCI 会在相关控件变化时重新校验。允许用户先停用存在冲突的 Web 服务。
	gateway.validate = function(sectionId, url) {
		if (!url || listeners.enabled.formvalue(sectionId) !== '1')
			return true;
		if (webhookEnabled.formvalue(sectionId) === '1')
			return _('Disable Webhook or clear the Gateway Peer URL.');
		var match = /^(tcp|udp):\/\/[^\/?#\s]\S*$/i.exec(url);
		if (!match || match[1].toLowerCase() !== (listeners.protocol.formvalue(sectionId) || listeners.protocol.default))
			return _('Use a Gateway Peer URL that matches the Web service protocol (udp:// or tcp://).');
		return true;
	};
}

function addAdvanced(s) {
	var log = s.taboption('advanced', form.ListValue, 'web_weblog', _('Web Log Level'));
	settings.logLevels.forEach(function(level) { log.value(level[0], level[1]); });
	s.taboption('advanced', form.Value, 'webbin', _('Web Binary Path'));
	s.taboption('advanced', form.Value, 'web_geoip_db', _('GeoIP Database Path'));
	return s.taboption('advanced', form.Value, 'web_db_path', _('Database Path'),
		_('Database files are restricted to /etc/easytier or /var/lib/easytier by the reset operation.'));
}

async function resetWebDatabase(dbPath, sectionId) {
	var saved = dbPath.cfgvalue(sectionId) || '';
	var sections = uci.sections('easytier', 'easytier');
	var mismatch = _('The database path has changed. Apply or discard the changes and reload this page before deleting the database.');

	// cfgvalue 可能是 LuCI 会话暂存值。确认前后都与管理脚本实际读取的设备配置核对。
	async function checkTarget() {
		if (!sections.length || sections[0]['.name'] !== sectionId || dbPath.formvalue(sectionId) !== saved)
			throw new Error(mismatch);
		var [status, changes] = await Promise.all([easytier.read('status'), uci.changes()]);
		// 同一会话的其他页面也可能暂存了新的数据库路径。
		var pending = easytier.hasPendingChanges(changes, ['web_db_path']);
		if (pending || status.web_db_path !== saved || dbPath.formvalue(sectionId) !== saved)
			throw new Error(mismatch);
		if (status.web_running !== false)
			throw new Error(_('Stop EasyTier Web before deleting the database.'));
	}

	try {
		await checkTarget();
		var target = saved || '/etc/easytier/et.db';
		if (!window.confirm(_('EasyTier Web must be stopped. Permanently delete the following database and its WAL and SHM files?') +
			'\n\n' + target + '\n' + target + '-wal\n' + target + '-shm'))
			return;
		await checkTarget();
		var result = await easytier.manage('reset-database');
		easytier.notify(result.message);
	}
	catch (error) {
		easytier.notify(error.message, 'error');
	}
}

function addMaintenance(s, dbPath) {
	var resetDatabase = s.taboption('maintenance', form.Button, '_reset_database', _('Reset Database'));
	resetDatabase.inputtitle = _('Delete Web Database');
	resetDatabase.inputstyle = 'remove';
	resetDatabase.onclick = function(ev, sectionId) {
		if (!s.map.readonly)
			return resetWebDatabase(dbPath, sectionId);
	};
	dbPath.onchange = function(ev, sectionId, path) {
		var field = s.map.findElement('data-field', resetDatabase.cbid(sectionId));
		var button = field && field.querySelector('button');
		if (button && !button.classList.contains('spinning'))
			button.disabled = s.map.readonly || path !== (dbPath.cfgvalue(sectionId) || '');
	};
}

return view.extend({
	load: async function() {
		var [, status] = await Promise.all([uci.load('easytier'), L.resolveDefault(easytier.read('status'), null)]);
		return status;
	},
	render: function(data) {
		var m = new form.Map('easytier', _('EasyTier Web Console'),
			_('Configure the self-hosted EasyTier Web Console service.'));
		var s = m.section(form.TypedSection, 'easytier');
		s.anonymous = true;
		s.addremove = false;
		s.tab('general', _('General Settings'));
		s.tab('network', _('Network and Firewall'), _('WAN access applies only to ports entered under General Settings.'));
		s.tab('accounts', _('Accounts and Sign-in'));
		s.tab('gateway', _('Gateway and Webhook'));
		s.tab('advanced', _('Advanced Settings'));
		s.tab('maintenance', _('Database Maintenance'),
			_('Stop EasyTier Web and apply any database path changes before deleting the database. This action cannot be undone.'));

		var hasWeb272 = settings.versionAtLeast(data, 'web', '2.7.2');
		var listeners = addListeners(s, hasWeb272);
		addAccounts(s, hasWeb272);
		addGateway(s, listeners);
		var dbPath = addAdvanced(s);
		addMaintenance(s, dbPath);
		settings.prepare(s);
		return m.render();
	}
});
