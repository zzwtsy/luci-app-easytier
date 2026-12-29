'use strict';
'require baseclass';
'require dom';
'require easytier.common as easytier';

var progress = {
	checking: _('Checking the latest stable release on GitHub…'),
	downloading: _('Downloading the release archive…'),
	verifying: _('Verifying the SHA256 checksum…'),
	installing: _('Validating and installing Core and CLI…')
};

var failures = {
	busy: _('Another installation is in progress. Try again later.'),
	config: _('Unable to verify the active EasyTier settings.'),
	arch: _('No compatible release was found for this device architecture.'),
	network: _('Could not reach the GitHub API. Check connectivity and the API rate limit.'),
	metadata: _('The release or its official SHA256 checksum is missing or invalid.'),
	version: _('Could not verify the installed Core or CLI version.'),
	path: _('Use easytier-core and easytier-cli in the same directory. Check permissions and avoid symbolic links.'),
	stale: _('The update information has changed or expired. Check for updates again.'),
	space: _('Not enough space to download and install Core and CLI.'),
	proxy: _('The custom proxy must resolve to a public IP address. Check its domain name and DNS settings.'),
	download: _('Download failed. Check connectivity or try another download method.'),
	checksum: _('The archive does not match the official SHA256 checksum. Nothing was installed.'),
	archive: _('The archive does not contain a valid Core and CLI pair.'),
	install: _('Could not install Core and CLI. Check the target directory and available space.'),
	interrupted: _('The update was interrupted. Check the installed version before trying again.')
};

function statusText(messages, key) {
	return Object.prototype.hasOwnProperty.call(messages, key) ? messages[key] : '';
}

// 保留原始路径逐段检查，避免 URL 解析器提前折叠反斜杠或父目录。
function proxyPrefix(input) {
	var value = input.trim();
	if (!value.endsWith('/'))
		value += '/';
	if (value.length > 512)
		return null;
	var parts = /^https:\/\/([A-Za-z0-9.-]{1,253})(?::([1-9][0-9]{0,4}))?(\/.*)$/.exec(value);
	if (!parts || Number(parts[2]) > 65535)
		return null;
	var labels = parts[1].split('.');
	if (labels.length < 2 || !/^[A-Za-z]/.test(labels[labels.length - 1]) || !labels.every(function(label) {
		return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label);
	}))
		return null;
	return parts[3].split('/').slice(1, -1).every(function(segment) {
		return /^[A-Za-z0-9._~-]+$/.test(segment) && segment !== '.' && segment !== '..';
	}) ? value : null;
}

function create(actions, button, checkPaths) {
	var release, status = {}, generation = 0;
	var current = E('strong'), cli = E('span');
	var details = E('div', { class: 'et-component' });
	var message = E('p', { role: 'status', 'aria-atomic': 'true' });
	var check = button(_('Check for Updates'), 'cbi-button-action', function() { return start(false); });
	var install = button(_('Install Core and CLI'), 'cbi-button-apply', function() { return start(true); });
	var source = E('select', { id: 'et-update-source', class: 'cbi-input-select', 'aria-describedby': 'et-update-help' }, [
		E('option', { value: 'direct' }, _('GitHub (direct)')),
		E('option', { value: 'gh-proxy' }, 'https://gh-proxy.org/'),
		E('option', { value: 'custom' }, _('Custom proxy'))
	]);
	var proxyLabel = E('label', { for: 'et-update-proxy' }, _('HTTPS prefix'));
	var proxy = E('input', {
		id: 'et-update-proxy', class: 'cbi-input-text', type: 'text', inputmode: 'url',
		autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://proxy.example.org/',
		'aria-describedby': 'et-update-proxy-help et-update-proxy-error'
	});
	var proxyHelp = E('p', { id: 'et-update-proxy-help' },
		_('Use a public HTTPS domain that returns the ZIP directly. The full GitHub download URL is appended to this prefix. The prefix is not saved.'));
	var proxyError = E('p', { id: 'et-update-proxy-error', class: 'et-error', role: 'alert' });
	var focusProxy = false;

	function clearProxyError() {
		proxy.removeAttribute('aria-invalid');
		proxyError.textContent = '';
		focusProxy = false;
	}

	function changeSource() {
		proxyLabel.hidden = proxy.hidden = proxyHelp.hidden = source.value !== 'custom';
		proxy.disabled = source.disabled || proxy.hidden;
		clearProxyError();
	}

	source.addEventListener('change', changeSource);
	proxy.addEventListener('input', clearProxyError);
	source.value = 'direct';
	changeSource();
	var element = E('div', { class: 'et-update' }, [
		E('h4', {}, _('Core and CLI Update')),
		E('div', { class: 'et-component' }, [
			E('span', {}, [_('Installed Core'), ' · ', current]), cli, check
		]),
		message, details,
		E('div', { class: 'et-actions' }, [
			E('label', { for: 'et-update-source' }, _('Download via')), source, proxyLabel, proxy, install
		]),
		proxyError, proxyHelp,
		E('p', { id: 'et-update-help' }, _('Only the archive can use the proxy. The version and SHA256 checksum always come directly from GitHub.'))
	]);

	function reset() {
		generation++;
		release = null;
		cli.hidden = true;
		cli.textContent = '';
		install.disabled = true;
		dom.content(details, []);
		message.classList.remove('et-error');
		message.textContent = '';
	}

	function update(next, editable) {
		if (release && (release.path !== next.easytierbin || status.core_version !== next.core_version ||
		    status.core_installed !== next.core_installed))
			reset();
		status = next;
		var version = release ? release.current : status.core_version;
		var absent = release ? !release.current : status.core_installed === false;
		current.textContent = absent ? _('Not installed') : version && version !== 'unknown' ? version : _('Version unknown');
		cli.hidden = !release;
		check.disabled = source.disabled = !editable;
		proxy.disabled = !editable || proxy.hidden;
		if (focusProxy && !proxy.disabled) {
			proxy.focus();
			focusProxy = false;
		}
		install.disabled = !editable || !release || release.state !== 'available';
	}

	function showRelease(result) {
		if (result.path !== status.easytierbin)
			throw new Error(failures.stale);
		var size = result.size;
		if (typeof result.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(result.version) ||
		    typeof result.arch !== 'string' || !result.arch || !Number.isSafeInteger(size) || size < 1)
			throw new Error(failures.metadata);
		release = result;
		dom.content(cli, [_('Installed CLI'), ' · ', E('strong', {}, [result.cli || _('Not installed')])]);
		dom.content(details, [
			E('span', {}, [_('Latest stable release'), ' · ', E('strong', {}, [result.version])]),
			E('span', {}, [result.arch, ' · ', (size / 1048576).toFixed(1), ' MiB']),
			E('a', { href: 'https://github.com/EasyTier/EasyTier/releases/tag/v' + result.version,
				target: '_blank', rel: 'noopener noreferrer' }, _('Release notes'))
		]);
		if (result.state === 'installed')
			dom.content(message, [
				_('Core and CLI installed. Start or restart EasyTier to use the new programs.'), ' ',
				E('a', { href: '#easytier-services' }, _('Service Status'))
			]);
		else if (result.state === 'available')
			message.textContent = result.current && result.cli ? _('An update is available.') : _('Core and CLI are available to install.');
		else if (result.current !== result.version || result.cli !== result.version)
			message.textContent = _('A newer Core or CLI is installed. Downgrades are not supported.');
		else
			message.textContent = _('No newer stable release is available.');
	}

	// 只跟踪本次请求。其他会话启动的新任务不能覆盖当前用户确认的版本和路径。
	async function follow(id, installing) {
		if (!id || typeof id !== 'string')
			throw new Error(_('Invalid reply from EasyTier helper'));
		var deadline = Date.now() + 600000;
		for (var attempt = 0; attempt < 400 && Date.now() < deadline; attempt++) {
			var result = await easytier.read('update-status');
			if (result.id !== id)
				throw new Error(failures.stale);
			if (result.state === 'failed')
				throw new Error(statusText(failures, result.reason) || _('EasyTier operation failed'));
			if (!installing && ['current', 'available'].includes(result.state))
				return showRelease(result);
			if (installing && result.state === 'installed') {
				await actions.refresh();
				return showRelease(result);
			}
			var text = statusText(progress, result.state);
			if (!text)
				throw new Error(_('Invalid reply from EasyTier helper'));
			if (message.textContent !== text)
				message.textContent = text;
			await new Promise(function(resolve) { window.setTimeout(resolve, 1500); });
		}
		throw new Error(_('The router may still be updating. Reopen Program Management to check progress.'));
	}

	async function start(installing, existingId) {
		try {
			if (existingId)
				return await follow(existingId, installing);
			var selected = release, mirror = source.value, prefix;
			if (installing && mirror === 'custom') {
				prefix = proxyPrefix(proxy.value);
				if (!prefix) {
					proxy.setAttribute('aria-invalid', 'true');
					proxyError.textContent = _('Enter an HTTPS prefix such as https://proxy.example.org/. Use a domain name without credentials, a query or a fragment.');
					focusProxy = true;
					return;
				}
				clearProxyError();
				proxy.value = prefix;
			}
			await checkPaths();
			if (installing) {
				if (!selected || selected.state !== 'available' || selected !== release || !['direct', 'gh-proxy', 'custom'].includes(mirror))
					throw new Error(failures.stale);
				var params = [selected.id, mirror];
				if (prefix)
					params.push(prefix);
				var cliPath = selected.path.replace(/[^\/]+$/, 'easytier-cli');
				if (!window.confirm(_('Install EasyTier %s to these paths?').format(selected.version) +
					'\n\n' + selected.path + '\n' + cliPath + '\n\n' +
					(prefix ? _('Custom proxy') + '\n' + prefix + '\n\n' : '') +
					_('Existing binaries will be replaced. Package records and Web will not change. Restart the service to use the new version.')))
					return;
				await checkPaths();
				if (selected !== release)
					throw new Error(failures.stale);
			}
			reset();
			message.textContent = installing ? progress.downloading : progress.checking;
			var job = installing ? await easytier.manage('install-update', params) :
				await easytier.manage('check-update');
			await follow(job.id, installing);
		}
		catch (error) {
			reset();
			message.classList.add('et-error');
			message.textContent = error.message;
		}
	}

	// 重新展开时只读路由器上的任务状态，不自动向 GitHub 检查更新。
	async function resume() {
		if (check.disabled)
			return;
		var request = generation;
		var result = await L.resolveDefault(easytier.read('update-status'), null);
		if (request === generation && !check.disabled && result && result.id && statusText(progress, result.state)) {
			reset();
			return actions.run(check, function() { return start(result.state !== 'checking', result.id); });
		}
	}

	return { element: element, update: update, reset: reset, resume: resume };
}

return baseclass.extend({ create: create });
