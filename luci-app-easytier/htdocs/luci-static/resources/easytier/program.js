'use strict';
'require baseclass';
'require ui';
'require dom';
'require uci';
'require easytier.common as easytier';
'require easytier.update as coreUpdate';

function validPath(path) {
	return /^\/[A-Za-z0-9_.\/-]+$/.test(path) && !path.includes('..') && !/\/\.?$/.test(path);
}

function sendFile(file, progress) {
	return new Promise(function(resolve, reject) {
		var body = new FormData();
		var request = new XMLHttpRequest();
		// 固定上传位置和权限。归档校验与事务替换仍由设备端负责。
		body.append('sessionid', L.env.sessionid);
		body.append('filename', '/tmp/easytier-upload');
		body.append('filemode', '600');
		body.append('filedata', file, file.name);
		request.open('POST', L.env.cgi_base + '/cgi-upload', true);
		request.responseType = 'json';
		request.upload.onprogress = function(event) {
			if (event.lengthComputable)
				progress.value = Math.round(event.loaded * 100 / event.total);
		};
		request.onabort = request.onerror = function() { reject(new Error(_('Upload request failed.'))); };
		request.onload = function() {
			// cgi-upload 在写入失败时也可能返回 HTTP 200。
			var response = request.response;
			if (request.status < 200 || request.status >= 300 || !response || response.failure || response.size !== file.size)
				reject(new Error(_('Upload was rejected.')));
			else
				resolve();
		};
		request.send(body);
	});
}

// 每次渲染独享输入和上传状态，所有写操作共用概览的操作锁。
function create(sid, actions) {
	var status = {}, locked = true;
	var refs = {
		corePath: E('input', { id: 'et-core-path', 'aria-describedby': 'et-path-hint', class: 'cbi-input-text', type: 'text' }),
		webPath: E('input', { id: 'et-web-path', 'aria-describedby': 'et-path-hint', class: 'cbi-input-text', type: 'text' }),
		targets: E('div', { class: 'et-targets' }),
		pathHint: E('p', { id: 'et-path-hint', role: 'status' }),
		file: E('input', { type: 'file', accept: '.zip,.tar,.tar.gz,.tgz,easytier-core,easytier-cli,easytier-web-embed',
			'aria-label': _('Select an official EasyTier binary or release archive.'), 'aria-describedby': 'et-upload-help' }),
		progress: E('progress', { max: 100, value: 0, 'aria-label': _('Upload progress'), style: 'display:none;' }),
		message: E('p', { role: 'status' }, _('Select an official EasyTier binary or release archive.'))
	};

	function button(title, style, handler) {
		return E('button', {
			class: 'btn cbi-button ' + style,
			click: function(ev) { return actions.run(ev.currentTarget, handler); }
		}, title);
	}
	refs.save = button(_('Save Binary Paths'), 'cbi-button-save', savePaths);
	refs.install = button(_('Upload and Install'), 'cbi-button-action', upload);
	var updater = coreUpdate.create(actions, button, checkBinaryPaths);

	refs.corePath.defaultValue = (sid && uci.get('easytier', sid, 'easytierbin')) || '/usr/bin/easytier-core';
	refs.webPath.defaultValue = (sid && uci.get('easytier', sid, 'webbin')) || '/usr/bin/easytier-web';
	[refs.corePath, refs.webPath].forEach(function(input) {
		input.value = input.defaultValue;
		input.addEventListener('input', updateControls);
	});
	refs.file.addEventListener('change', function() {
		refs.message.textContent = '';
		updateControls();
	});

	var element = E('details', { class: 'cbi-section', id: 'easytier-program' }, [
		E('summary', {}, _('Program Management')),
		E('p', {}, _('For programs installed with opkg or apk, use the package manager to keep its records in sync.')),
		E('div', { class: 'et-paths' }, [
			E('label', { for: 'et-core-path' }, [_('Core Binary Path'), refs.corePath]),
			E('label', { for: 'et-web-path' }, [_('Web Binary Path'), refs.webPath])
		]),
		refs.save, refs.pathHint,
		E('hr'),
		updater.element,
		E('hr'),
		E('h4', {}, _('Manual Installation')),
		E('p', { id: 'et-upload-help' }, _('Supported archive formats: ZIP, TAR, TAR.GZ, and TGZ. Supported binaries: easytier-core, easytier-cli, and easytier-web-embed.')),
		refs.targets, refs.file, refs.progress, refs.message, refs.install
	]);
	element.addEventListener('toggle', function() {
		if (element.open)
			return updater.resume();
	});

	function pathsMatch(s) {
		return s && s.etcmd && s.easytierbin === refs.corePath.value && s.webbin === refs.webPath.value;
	}

	function pathsSaved() {
		return refs.corePath.value === refs.corePath.defaultValue && refs.webPath.value === refs.webPath.defaultValue;
	}

	function updateControls() {
		var editable = sid && !locked;
		var active = pathsSaved() && pathsMatch(status);
		refs.corePath.disabled = refs.webPath.disabled = !editable;
		refs.save.disabled = !editable || pathsSaved();
		refs.file.disabled = !editable;
		refs.install.disabled = !editable || !active || !refs.file.files.length;
		updater.update(status, editable && active);
		var hint = !sid || !status.etcmd ? _('Unable to verify the active EasyTier settings.') :
			active ? '' : _('Apply or discard the binary path changes before installing programs.');
		if (refs.pathHint.textContent !== hint)
			refs.pathHint.textContent = hint;
	}

	function update(current, disabled) {
		locked = disabled;
		if (status !== current) {
			status = current;
			var targets = [];
			if (status.etcmd && status.easytierbin && status.webbin) {
				var cli = status.easytierbin.replace(/[^\/]+$/, 'easytier-cli');
				targets.push(E('strong', {}, _('Active installation paths')));
				Object.entries({ Core: status.easytierbin, CLI: cli, Web: status.webbin }).forEach(function(entry) {
					targets.push(E('div', {}, [entry[0], ' · ', entry[1]]));
				});
			}
			dom.content(refs.targets, targets);
		}
		updateControls();
	}

	async function savePaths() {
		var corePath = refs.corePath.value, webPath = refs.webPath.value;
		if (!sid || !validPath(corePath) || !validPath(webPath))
			throw new Error(_('Paths must be absolute and must not contain parent-directory components.'));
		// 仅暂存，不能悄悄应用本会话在其他 LuCI 页面所做的更改。
		if (corePath !== refs.corePath.defaultValue)
			uci.set('easytier', sid, 'easytierbin', corePath);
		if (webPath !== refs.webPath.defaultValue)
			uci.set('easytier', sid, 'webbin', webPath);
		await uci.save();
		refs.corePath.defaultValue = corePath;
		refs.webPath.defaultValue = webPath;
		await ui.changes.init();
		var status = await actions.refresh();
		var message = pathsMatch(status) ? _('Binary paths saved.') :
			_('Binary paths saved. Apply the pending LuCI changes to use them.');
		easytier.notify(message, 'info');
	}

	async function checkBinaryPaths() {
		var [status, changes] = await Promise.all([easytier.read('status'), uci.changes()]);
		actions.updateStatus(status);
		var pending = easytier.hasPendingChanges(changes, ['easytierbin', 'webbin']);
		if (pending || !pathsSaved() || !pathsMatch(status))
			throw new Error(_('Apply or discard the binary path changes before installing programs.'));
	}

	async function upload() {
		var file = refs.file.files[0];
		var uploaded = false;
		try {
			if (!file)
				throw new Error(_('Choose a file first.'));
			if (!/^(easytier-core|easytier-cli|easytier-web-embed|.+\.zip|.+\.tar|.+\.tar\.gz|.+\.tgz)$/.test(file.name))
				throw new Error(_('Unsupported file name.'));
			if (!file.size || file.size > 100 * 1024 * 1024)
				throw new Error(_('Choose a non-empty file of at most 100 MiB.'));
			await checkBinaryPaths();
			refs.message.textContent = _('Uploading…');
			refs.progress.style.display = '';
			refs.progress.value = 0;
			await sendFile(file, refs.progress);
			uploaded = true;
			// 上传期间另一个页面可能修改了路径，安装前重新核对。
			await checkBinaryPaths();
			refs.message.textContent = _('Validating and installing…');
			uploaded = false;
			await easytier.manage('install-upload', [file.name]);
			updater.reset();
			await actions.refresh();
			dom.content(refs.message, [
				_('Installation complete. Start or restart EasyTier to use the new programs.'), ' ',
				E('a', { href: '#easytier-services' }, _('Service Status'))
			]);
		}
		catch (error) {
			refs.message.textContent = error.message + (uploaded ? ' ' +
				_('Installation cancelled. The next upload will replace /tmp/easytier-upload.') : '');
		}
		finally {
			refs.progress.style.display = 'none';
		}
	}

	return { element: element, update: update };
}

return baseclass.extend({ create: create });
