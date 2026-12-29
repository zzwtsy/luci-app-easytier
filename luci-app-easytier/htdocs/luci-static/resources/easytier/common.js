'use strict';
'require baseclass';
'require fs';
'require ui';

// 路径、命令输出和错误信息用文本子节点显示，避免被 LuCI 解析为 HTML。
function notify(message, level) {
	var role = level === 'error' || level === 'warning' ? 'alert' : 'status';
	var content = E('p', { role: role }, Array.isArray(message) ? message : [message]);
	if (level)
		ui.addNotification(null, content, level);
	else
		ui.addNotification(null, content);
}

// 删除整段或重命名目标选项时，也不能假定会话值已在设备上生效。
function hasPendingChanges(changes, keys) {
	return (changes.easytier || []).some(function(change) {
		return change.length < 3 || keys.includes(change[2]) ||
			(change[0] === 'rename' && keys.includes(change[3]));
	});
}

function parseReply(output) {
	var reply;
	try {
		reply = JSON.parse(output);
	}
	catch (e) {
		throw new Error(_('Invalid reply from EasyTier helper'));
	}
	if (!reply || typeof reply !== 'object' || Array.isArray(reply))
		throw new Error(_('Invalid reply from EasyTier helper'));
	return reply;
}

async function callRead(action, params) {
	var result = await fs.exec('/usr/libexec/easytier/rpc', [action].concat(params || []));
	if (result.code !== 0)
		throw new Error(result.stderr || _('EasyTier status request failed'));
	return parseReply(result.stdout);
}

async function callManage(action, params) {
	var result = await fs.exec('/usr/libexec/easytier/manage', [action].concat(params || []));
	var reply = parseReply(result.stdout);
	// 辅助程序只返回固定文案，翻译键与两个管理脚本一起检查。
	if (typeof reply.message === 'string')
		reply.message = _(reply.message);
	if (result.code !== 0 || reply.success !== true)
		throw new Error(reply.message || result.stderr || _('EasyTier operation failed'));
	return reply;
}

function initAction(action) {
	// 服务动作单独走 init 脚本，不让页面直接执行任意 shell 命令。
	if (!['start', 'stop', 'restart'].includes(action))
		return Promise.reject(new Error(_('Service action failed')));
	return fs.exec('/etc/init.d/easytier', [action]).then(function(result) {
		if (result.code !== 0)
			return Promise.reject(new Error(result.stderr || _('Service action failed')));
		return result;
	});
}

function reachedTarget(action, status) {
	if (!status)
		return false;
	if (action === 'stop')
		return status.core_running === false && status.web_running === false;
	return (status.core_enabled || status.web_enabled) &&
		status.core_running === status.core_enabled && status.web_running === status.web_enabled &&
		typeof status.core_running === 'boolean' && typeof status.web_running === 'boolean';
}

// init 脚本返回时 procd 可能仍在启动进程，按实际状态反馈，不把退出码当作启动成功。
async function requestService(action, refresh) {
	try {
		await initAction(action);
	}
	catch (error) {
		notify(error.message, 'error');
		if (refresh)
			await L.resolveDefault(refresh(), null);
		return false;
	}

	for (var attempt = 0; attempt < 3; attempt++) {
		if (attempt)
			await new Promise(function(resolve) { window.setTimeout(resolve, 1000); });
		var status = await L.resolveDefault(refresh ? refresh() : callRead('status'), null);
		if (reachedTarget(action, status)) {
			var message = action === 'stop' ? _('EasyTier has stopped.') : _('All enabled EasyTier components are running.');
			notify(message, 'info');
			return true;
		}
	}
	notify([
		_('The service request was sent, but the expected state could not be confirmed.'), ' ',
		E('a', { href: L.url('admin/vpn/easytier/diagnostics') }, _('Open Diagnostics'))
	], 'warning');
	return false;
}

return baseclass.extend({
	notify: notify,
	hasPendingChanges: hasPendingChanges,
	read: callRead,
	manage: callManage,
	service: initAction,
	requestService: requestService
});
