'use strict';
'require view';
'require fs';
'require uci';
'require easytier.common as easytier';

var configPath = '/etc/easytier/config.toml';
var machineIdPath = '/etc/easytier/et_machine_id';

async function readFile(path) {
	try {
		return { value: await fs.read(path) };
	}
	catch (error) {
		// rpcd 对尚未创建的文件和空文件分别返回 NotFound 和 NoData。
		if (error.name === 'NotFoundError' || error.name === 'NoDataError')
			return { value: '' };
		return { error: error };
	}
}

async function startupWarning() {
	var unavailable = { message: _('Unable to verify the active EasyTier settings.') };
	try {
		// 整个服务会一起重启，需同时检查两组件的启用开关和路径。
		var [status, changes] = await Promise.all([easytier.read('status'), uci.changes()]);
		var keys = ['etcmd', 'enabled', 'easytierbin', 'web_enabled', 'webbin'];
		if (easytier.hasPendingChanges(changes, keys))
			return { message: _('Apply or discard pending EasyTier startup changes first.') };
		if (!['etcmd', 'config', 'web'].includes(status.etcmd) ||
		    typeof status.core_enabled !== 'boolean' || typeof status.core_installed !== 'boolean')
			return unavailable;
		if (status.etcmd !== 'config')
			return { message: _('The current startup method does not use this file. Set Startup Method to Configuration File in the settings for it to take effect.') };
		if (!status.core_enabled)
			return { message: _('Enable EasyTier Core in Settings to use this file.') };
		if (!status.core_installed)
			return { message: _('Check the EasyTier Core program and its path on the Overview page.'), overview: true };
		return null;
	}
	catch (error) {
		return unavailable;
	}
}

async function saveConfig(content) {
	// 384 是 fs.write 接受的十进制权限值，对应仅 root 可读写的 0600。
	content = content.replace(/\r\n/g, '\n');
	await fs.write(configPath, content, 384);
	easytier.notify(_('Configuration file saved.'));
	return content;
}

async function saveMachineId(value) {
	value = value.trim();
	if (value && !/^[A-Za-z0-9-]{1,128}$/.test(value))
		throw new Error(_('Machine ID may contain only letters, numbers, and hyphens.'));
	if (value) {
		await fs.write(machineIdPath, value + '\n', 384);
		easytier.notify(_('Machine ID saved.'));
	}
	else {
		await fs.remove(machineIdPath);
		easytier.notify(_('Machine ID removed. A new ID will be generated when required.'));
	}
	return value;
}

function fileEditor(file, input, saveLabel, write, checkStartup) {
	if (file.error)
		return E('div', { class: 'alert-message error', role: 'alert' }, [
			_('Unable to read this file. Reload the page before editing.'), ' ', file.error.message
		]);

	input.value = file.value;
	var saved = input.value;
	var writable = L.hasViewPermission();
	var busy = false;
	var canRestart = false;
	var dirty = E('span', { 'aria-live': 'polite' });
	var restore = E('button', {
		class: 'btn cbi-button cbi-button-reset',
		click: function() {
			input.value = saved;
			update();
			input.focus();
		}
	}, _('Restore Saved Value'));
	var save = E('button', {
		class: 'btn cbi-button cbi-button-save',
		click: function() { return run(false); }
	}, saveLabel);
	var actions = [dirty, restore, save];
	if (checkStartup) {
		var restart = E('button', {
			id: 'easytier-toml-restart',
			class: 'btn cbi-button cbi-button-positive',
			click: function() { return run(true); }
		}, _('Restart EasyTier (Core and Web)'));
		actions.push(restart);
	}

	function warnBeforeLeaving(event) {
		event.preventDefault();
		event.returnValue = true;
	}

	function update() {
		var changed = input.value !== saved;
		if (changed)
			window.addEventListener('beforeunload', warnBeforeLeaving);
		else
			window.removeEventListener('beforeunload', warnBeforeLeaving);
		input.readOnly = busy || !writable;
		var message = changed ? _('Unsaved changes') : '';
		if (dirty.textContent !== message)
			dirty.textContent = message;
		save.disabled = restore.disabled = input.readOnly || !changed;
		if (restart) {
			restart.style.display = canRestart && !changed ? '' : 'none';
			restart.disabled = input.readOnly || changed || !canRestart;
		}
	}

	async function run(restarting) {
		var button = restarting ? restart : save;
		if (busy || !writable || button.disabled)
			return;
		var focused = document.activeElement === button;
		busy = true;
		button.classList.add('spinning');
		update();
		try {
			if (restarting) {
				// 其他页面可能在保存后切换启动方式，点击时重新核对。
				canRestart = await checkStartup();
				if (canRestart && input.value === saved && await easytier.requestService('restart'))
					canRestart = false;
			}
			else {
				canRestart = false;
				var draft = input.value;
				saved = await write(draft);
				if (input.value === draft)
					input.value = saved;
				if (checkStartup)
					canRestart = await checkStartup();
			}
		}
		catch (error) {
			easytier.notify(error.message, 'error');
		}
		finally {
			button.classList.remove('spinning');
			busy = false;
			update();
			if (focused && document.activeElement === document.body)
				(button.disabled ? input : button).focus({ preventScroll: true });
		}
	}

	input.addEventListener('input', update);
	update();
	return E('div', {}, [
		input,
		E('div', { class: 'et-editor-actions' }, actions)
	]);
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		return Promise.all([readFile(configPath), readFile(machineIdPath), startupWarning()]);
	},
	render: function(data) {
		var config = E('textarea', {
			id: 'easytier-toml-config',
			class: 'cbi-input-textarea',
			rows: 24,
			spellcheck: 'false',
			'aria-labelledby': 'et-toml-title',
			'aria-describedby': 'et-toml-help'
		});
		var machineId = E('input', {
			id: 'easytier-machine-id',
			class: 'cbi-input-text',
			type: 'text',
			'aria-labelledby': 'et-machine-title',
			'aria-describedby': 'et-machine-help'
		});
		if (!data[1].error)
			data[1].value = data[1].value.trim();

		var message = E('span');
		var link = E('a');
		var banner = E('div', { class: 'alert-message', role: 'status' }, [message, ' ', link]);
		function showWarning(warning) {
			message.textContent = warning ? warning.message : '';
			if (warning) {
				link.href = L.url('admin/vpn/easytier/' + (warning.overview ? 'status' : 'config'));
				link.textContent = warning.overview ? _('Overview') : _('Open Settings');
			}
			banner.style.display = warning ? '' : 'none';
			return !warning;
		}
		showWarning(data[2]);

		return E('div', { class: 'cbi-map et-editor' }, [
			E('link', { rel: 'stylesheet', href: L.resource('easytier/easytier.css') }),
			E('h2', { id: 'et-toml-title' }, _('EasyTier Configuration File')),
			E('div', { class: 'cbi-section' }, [
				banner,
				E('p', { id: 'et-toml-help' }, _('Edit /etc/easytier/config.toml. The Core startup method must be set to Configuration File for this file to be used.')),
				fileEditor(data[0], config, _('Save Configuration File'), saveConfig, async function() {
					return showWarning(await startupWarning());
				})
			]),
			E('div', { class: 'cbi-section' }, [
				E('h3', { id: 'et-machine-title' }, _('Machine ID')),
				E('p', { id: 'et-machine-help' }, _('Used by the EasyTier Web configuration mode. Leave empty to generate an ID on service start.')),
				fileEditor(data[1], machineId, _('Save Machine ID'), saveMachineId)
			])
		]);
	}
});
