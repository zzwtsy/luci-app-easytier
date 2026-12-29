'use strict';
'require view';
'require dom';
'require poll';
'require easytier.common as easytier';
'require easytier.diagnostic as diagnostic';
'require easytier.diagnostic_table as diagnosticTable';

function replaceOutput(container, next) {
	var previous = container.firstElementChild;
	var left = previous.scrollLeft, top = previous.scrollTop;
	var active = document.activeElement;
	var restore = previous.contains(active);
	var row = restore && active.getAttribute('data-et-row');
	dom.content(container, next);
	if (left)
		next.scrollLeft = left;
	if (top)
		next.scrollTop = top;
	if (restore) {
		// 按实例和节点身份匹配；轮询后行序可能已变。节点消失时焦点留在结果区。
		var summary = row && Array.from(next.querySelectorAll('summary')).find(function(node) {
			return node.getAttribute('data-et-row') === row;
		});
		(summary || next).focus({ preventScroll: true });
	}
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,
	load: function() {
		return Promise.resolve();
	},
	render: function() {
		var self = this;
		var hash = window.location.hash.slice(1);
		this.currentSource = diagnostic.findSource(hash) ? hash : 'peer';
		this.currentText = '';
		this.result = null;
		this.expanded = new Set();
		var update = L.bind(this.displayResult, this);

		// 更新只使用元素引用：dom.content() 不接受字符串 id。
		var refs = this.refs = {
			output: E('div', {}, E('p', {}, _('Loading…'))),
			updated: E('span', { role: 'status' }),
			refresh: E('button', {
				type: 'button', class: 'btn cbi-button cbi-button-action',
				click: function() { return self.pendingRefresh || self.refresh(true); }
			}, _('Refresh')),
			copy: E('button', {
				type: 'button', class: 'btn cbi-button',
				'aria-disabled': 'true',
				click: L.bind(this.copyOutput, this)
			}, _('Copy Raw Output')),
			raw: E('input', { type: 'checkbox', change: update }),
			search: E('input', {
				type: 'search', class: 'cbi-input-text', placeholder: _('Search nodes'),
				'aria-label': _('Search nodes'), input: update
			}),
			sort: E('select', { class: 'cbi-input-select', 'aria-label': _('Sort by'), change: update }, [
				E('option', { value: '' }, _('Default order')),
				E('option', { value: 'name' }, _('%s (ascending)').format(_('Node'))),
				E('option', { value: 'ip' }, _('%s (ascending)').format(_('Virtual IP'))),
				E('option', { value: 'latency' }, _('%s (ascending)').format(_('Latency'))),
				E('option', { value: '-latency' }, _('%s (descending)').format(_('Latency'))),
				E('option', { value: 'loss' }, _('%s (ascending)').format(_('Packet Loss'))),
				E('option', { value: '-loss' }, _('%s (descending)').format(_('Packet Loss')))
			])
		};
		refs.rawLabel = E('label', { style: 'display:none;' }, [refs.raw, ' ', _('Raw Output')]);
		refs.filters = E('div', { class: 'et-toolbar', style: 'display:none;' }, [refs.search, refs.sort]);
		var sourceSelect = E('select', { class: 'cbi-input-select', 'aria-label': _('Diagnostic Source') },
			diagnostic.groups.map(function(group) {
				return E('optgroup', { label: group.label }, group.items.map(function(item) {
					return E('option', { value: item.key }, item.label);
				}));
			}));
		sourceSelect.value = this.currentSource;

		var intervalSelect = E('select', { class: 'cbi-input-select', 'aria-label': _('Auto Refresh') }, [
			E('option', { value: '0' }, _('Auto Refresh: Off')),
			E('option', { value: '5' }, _('Auto Refresh: 5s')),
			E('option', { value: '10' }, _('Auto Refresh: 10s')),
			E('option', { value: '30' }, _('Auto Refresh: 30s'))
		]);

		var clearButton = E('button', {
			type: 'button', class: 'btn cbi-button cbi-button-negative',
			click: function() {
				if (clearButton.getAttribute('aria-disabled') === 'true')
					return;
				clearButton.setAttribute('aria-disabled', 'true');
				return self.clearTemporaryLogs().finally(function() {
					clearButton.setAttribute('aria-disabled', 'false');
				});
			}
		}, _('Clear Temporary Log Files'));
		var maintenance = E('details', { class: 'cbi-section' }, [
			E('summary', {}, _('Log Maintenance')),
			E('p', {}, _('Only legacy temporary files are removed. System logs are kept.')),
			clearButton
		]);
		function updateMaintenance() {
			maintenance.open = false;
			maintenance.style.display = self.currentSource === 'log' && L.hasViewPermission() ? '' : 'none';
		}
		updateMaintenance();

		// 轮询函数保持稳定引用，便于切换间隔时移除旧的轮询项。
		this.pollFn = L.bind(function() { return this.refresh(false); }, this);

		sourceSelect.addEventListener('change', function() {
			self.currentSource = sourceSelect.value;
			if (diagnostic.findSource(self.currentSource))
				window.history.replaceState(window.history.state, '', '#' + self.currentSource);
			refs.search.value = refs.sort.value = '';
			refs.raw.checked = false;
			self.expanded = new Set();
			updateMaintenance();
			self.refresh(true);
		});
		intervalSelect.addEventListener('change', function() {
			poll.remove(self.pollFn);
			var seconds = parseInt(intervalSelect.value, 10);
			if (seconds > 0)
				poll.add(self.pollFn, seconds);
		});

		var page = E('div', { class: 'cbi-map et-diagnostics' }, [
			E('link', { rel: 'stylesheet', href: L.resource('easytier/easytier.css') }),
			E('h2', {}, _('EasyTier Diagnostics')),
			E('div', { class: 'cbi-section' }, [
				E('div', { class: 'et-toolbar' }, [
					sourceSelect, intervalSelect, refs.refresh, refs.copy, refs.rawLabel, refs.updated
				]),
				refs.filters,
				refs.output
			]),
			maintenance
		]);

		this.refresh(false);
		return page;
	},
	displayResult: function() {
		var result = this.result;
		var refs = this.refs;
		var alternate = result.text && (result.rows || result.text !== result.display);
		var raw = alternate && refs.raw.checked;
		var active = document.activeElement;
		var filters = result.rows && this.currentSource === 'peer' && !raw;
		refs.rawLabel.style.display = alternate ? '' : 'none';
		refs.filters.style.display = filters ? '' : 'none';
		if ((!filters && refs.filters.contains(active)) || (!alternate && active === refs.raw))
			refs.refresh.focus({ preventScroll: true });

		var next;
		if (result.error)
			next = E('div', { class: 'alert-message error', role: 'alert', tabindex: -1 }, [
				E('strong', {}, _('Diagnostic query failed')), E('pre', {}, [result.display])
			]);
		else if (result.rows && !raw)
			next = diagnosticTable.render(result.rows, this.currentSource, refs.search.value, refs.sort.value, this.expanded);
		else if (result.text)
			next = E('pre', {
				tabindex: 0, role: 'region',
				'aria-label': raw ? _('Raw Output') : diagnostic.findSource(this.currentSource).label
			}, [raw ? result.text : result.display]);
		else
			next = E('p', { role: 'status', tabindex: -1 }, [result.display]);
		replaceOutput(refs.output, next);
	},
	refresh: function(announce) {
		var self = this;
		var refs = this.refs;
		var source = this.currentSource;
		if (document.hidden && !announce)
			return Promise.resolve();
		if (this.pendingRefresh && !announce && source === this.requestSource)
			return this.pendingRefresh;

		// 切换来源时立即作废上次查询，后台轮询期间保留表格以免页面跳动。
		var background = !announce && this.result;
		this.currentText = '';
		refs.copy.setAttribute('aria-disabled', 'true');
		refs.refresh.setAttribute('aria-disabled', 'true');
		refs.output.setAttribute('aria-busy', 'true');
		refs.updated.setAttribute('aria-live', background ? 'off' : 'polite');
		refs.refresh.textContent = _('Refresh');
		refs.updated.textContent = background ? _('Loading…') : '';
		if (!background) {
			this.result = { text: '', display: _('Loading…') };
			this.displayResult();
		}

		// 同时只运行一条查询；切换数据源时，在当前请求结束后再加载最新选择。
		if (this.pendingRefresh) {
			this.refreshQueued = true;
			return this.pendingRefresh;
		}
		this.requestSource = source;
		function obsolete() {
			return source !== self.currentSource || self.refreshQueued;
		}
		this.pendingRefresh = diagnostic.query(source, obsolete).then(function(result) {
			if (obsolete())
				return;
			if (!background || background.error || background.text !== result.text) {
				self.result = result;
				self.displayResult();
			}
			self.currentText = result.text;
			refs.copy.setAttribute('aria-disabled', String(!result.text));
			refs.updated.textContent = _('Last updated: %s').format(new Date().toLocaleTimeString());
		}).catch(function(error) {
			if (obsolete())
				return;
			refs.updated.textContent = '';
			refs.refresh.textContent = _('Retry');
			var message = error && error.message || _('EasyTier status request failed');
			if (background && background.error && background.display === message)
				return;
			self.result = { text: '', error: true, display: message };
			self.displayResult();
		}).then(function() {
			self.pendingRefresh = null;
			if (self.refreshQueued) {
				self.refreshQueued = false;
				return self.refresh(true);
			}
			refs.output.setAttribute('aria-busy', 'false');
			refs.refresh.setAttribute('aria-disabled', 'false');
		});
		return this.pendingRefresh;
	},
	copyOutput: function() {
		var text = this.currentText;
		if (!text)
			return Promise.resolve();
		var done = function() {
			easytier.notify(_('Copied to clipboard.'));
		};
		var failed = function() {
			easytier.notify(_('Unable to copy to clipboard.'), 'error');
		};
		if (navigator.clipboard && navigator.clipboard.writeText)
			return navigator.clipboard.writeText(text).then(done, failed);
		// LuCI 常通过 HTTP 访问，剪贴板 API 可能不可用，退回选区复制。
		var active = document.activeElement;
		var area = document.createElement('textarea');
		area.value = text;
		area.style.position = 'fixed';
		area.style.opacity = '0';
		document.body.appendChild(area);
		try {
			area.select();
			document.execCommand('copy') ? done() : failed();
		}
		catch (e) {
			failed();
		}
		finally {
			document.body.removeChild(area);
			if (active)
				active.focus({ preventScroll: true });
		}
		return Promise.resolve();
	},
	clearTemporaryLogs: function() {
		if (!L.hasViewPermission() || this.currentSource !== 'log')
			return Promise.resolve();
		// 此操作只清理旧版临时日志文件；系统日志由 logread 管理，不在这里删除。
		return easytier.manage('clear-logs').then(function(result) {
			easytier.notify(result.message);
			if (this.currentSource === 'log')
				return this.refresh(false);
		}.bind(this)).catch(function(error) {
			easytier.notify(error.message, 'error');
		});
	}
});
