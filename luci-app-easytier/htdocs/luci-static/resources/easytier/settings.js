'use strict';
'require baseclass';

// rpc 返回已安装程序的 -V 输出。Core 与 Web 可独立更新，不能共用包版本。
function versionAtLeast(status, component, minimum) {
	var output = status && status[component + '_version'];
	var match = typeof output === 'string' &&
		/^(?:easytier-(core|web(?:-embed)?)\s+)?v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:[-+]\S+)?$/.exec(output.trim());
	if (!match || (match[1] && match[1].replace(/-embed$/, '') !== component))
		return false;
	var parts = minimum.split('.');
	for (var i = 0; i < 3; i++) {
		if (+match[i + 2] !== +parts[i])
			return +match[i + 2] > +parts[i];
	}
	return true;
}

// Web 接入地址、DERP 和 STUN 都要求 IPv6 字面量带方括号。
function validHostPort(value, requirePort) {
	var match = typeof value === 'string' && /^(\[[\da-f:.]+\]|[a-z\d.-]+)(?::(\d{1,5}))?$/i.exec(value);
	if (!match || (match[2] ? +match[2] < 1 || +match[2] > 65535 : requirePort))
		return false;
	var host = match[1];
	if (host[0] === '[') {
		try {
			return new window.URL('http://' + host).hostname.startsWith('[');
		}
		catch (error) {
			return false;
		}
	}
	var labels = host.split('.');
	if (/^[\d.]+$/.test(host))
		return labels.length === 4 && labels.every(function(part) {
			return String(+part) === part && +part <= 255;
		});
	return host.length <= 253 && labels.every(function(label) {
		return /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label);
	});
}

// 保留 LuCI 的选项卡切换、校验计数和会话记忆，只为可见标签补充键盘操作。
function navigateTabs(ev) {
	if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key))
		return;
	var links = Array.from(ev.currentTarget.querySelectorAll('li')).filter(function(tab) {
		return tab.style.display !== 'none';
	}).map(function(tab) { return tab.querySelector('a'); });
	var i = links.indexOf(ev.target);
	if (i < 0)
		return;
	ev.preventDefault();
	var next = ev.key === 'Home' ? 0 : ev.key === 'End' ? links.length - 1 :
		(i + (ev.key === 'ArrowLeft' ? -1 : 1) + links.length) % links.length;
	links[next].focus();
	links[next].click();
}

function activateTab(ev) {
	var pane = ev.currentTarget;
	var menu = pane.parentNode.previousElementSibling;
	if (!menu || !menu.classList.contains('cbi-tabmenu'))
		return;
	menu.addEventListener('keydown', navigateTabs);
	menu.querySelectorAll('li[data-tab]').forEach(function(tab) {
		var link = tab.querySelector('a');
		if (tab.dataset.tab === pane.dataset.tab)
			link.setAttribute('aria-current', 'page');
		else
			link.removeAttribute('aria-current');
	});
}

// 把 LuCI 的校验提示和原字段说明关联到同一输入框，触屏用户无需悬停。
function describeError(input, invalid) {
	var field = input.closest('.cbi-value');
	if (!field)
		return;
	var error = field.querySelector('.et-error');
	if (!invalid && !error)
		return;
	if (!error) {
		error = E('div', { class: 'et-error', id: field.id + '-error', role: 'alert' });
		field.querySelector('.cbi-value-field').appendChild(error);
	}
	var message = invalid ? input.getAttribute('data-tooltip') : '';
	if (error.textContent !== message)
		error.textContent = message;
	input.setAttribute('aria-invalid', String(invalid));
	input.setAttribute('aria-errormessage', error.id);
}

function describeField(field) {
	var input = field.querySelector('input:not([type="hidden"]), select, .cbi-dropdown, output');
	if (!input)
		return;
	// LuCI 复选框用随机 id 和 data-widget-id，标题的 for 不一定指向实际控件。
	var title = field.querySelector('.cbi-value-title');
	if (title && title.htmlFor !== input.id) {
		title.id = field.id + '-title';
		input.setAttribute('aria-labelledby', title.id);
	}
	var desc = field.querySelector('.cbi-value-description');
	if (desc) {
		desc.id = field.id + '-help';
		input.setAttribute('aria-describedby', desc.id);
	}
}

function prepare(section, starts) {
	var render = section.render;
	section.render = async function() {
		var root = await render.call(this);
		root.classList.add('et-settings');
		root.appendChild(E('link', { rel: 'stylesheet', href: L.resource('easytier/easytier.css') }));
		root.addEventListener('validation-failure', function(ev) { describeError(ev.target, true); });
		root.addEventListener('validation-success', function(ev) { describeError(ev.target, false); });
		root.querySelectorAll('[data-tab]').forEach(function(pane) {
			pane.addEventListener('cbi-tab-active', activateTab);
			var group;
			pane.querySelectorAll('.cbi-value[data-name]').forEach(function(field) {
				describeField(field);
				var start = starts && starts[field.dataset.name];
				if (start) {
					var folded = start[1];
					group = E(folded ? 'details' : 'div', { class: 'et-group' }, [
						E(folded ? 'summary' : 'h4', {}, start[0])
					]);
					field.before(group);
				}
				if (group)
					group.appendChild(field);
			});
		});
		return root;
	};

	// LuCI 通过标签页的直接子节点判断它是否为空。模式切换时同步隐藏空分组。
	var check = section.checkDepends;
	section.checkDepends = function(ev, n) {
		var changed = check.call(this, ev, n);
		// LuCI 的标签错误计数也包含隐藏字段。重新显示时由 LuCI 再次校验。
		this.map.root.querySelectorAll('.cbi-value.hidden .cbi-input-invalid').forEach(function(input) {
			input.classList.remove('cbi-input-invalid');
			describeError(input, false);
		});
		this.map.root.querySelectorAll('.et-group').forEach(function(group) {
			group.classList.toggle('hidden', !group.querySelector('.cbi-value:not(.hidden)'));
			if (group.querySelector('.cbi-value:not(.hidden) .cbi-input-invalid'))
				group.open = true;
		});
		return changed;
	};
}

return baseclass.extend({
	prepare: prepare,
	versionAtLeast: versionAtLeast,
	validHostPort: validHostPort,
	logLevels: [
		['off', _('Off')], ['error', _('Error')], ['warn', _('Warning')],
		['info', _('Info')], ['debug', _('Debug')], ['trace', _('Trace')]
	]
});
