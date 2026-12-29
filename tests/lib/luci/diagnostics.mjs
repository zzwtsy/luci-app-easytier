import { loadModule } from './loader.mjs';
import { createDom } from './dom.mjs';

export function createView(writable = true, hash = '#stats') {
	const requests = [];
	const clipboard = [];
	const { elements, E, document, dom } = createDom();
	const management = [];
	const polling = new Map();
	document.hidden = true;
	const window = {
		location: { hash },
		history: { replaceState(state, title, hash) { window.location.hash = hash; } }
	};
	const translations = {
		'Peer RPC Errors': '节点 RPC 错误',
		'Action': '动作',
		'Drop (no response)': '丢弃（不响应）',
		'EasyTier Core is not running': 'EasyTier Core 未运行'
	};
	const navigator = { clipboard: { writeText: async text => { clipboard.push(text); } } };
	const page = loadModule('view/easytier/diagnostics', {
		_: text => translations[text] || text,
		E, document, dom, window, navigator,
		L: { bind: (fn, ctx) => fn.bind(ctx), hasViewPermission: () => writable, resource: path => path },
		ui: { addNotification() {} },
		poll: { add: (fn, seconds) => polling.set(fn, seconds), remove: fn => polling.delete(fn) },
		'easytier.common': {
			read(action, args) {
				return new Promise((resolve, reject) => {
					requests.push({ action, args: [...args], resolve, reject });
				});
			},
			async manage(action) {
				management.push(action);
				return { message: 'done' };
			}
		}
	});
	page.render();
	document.hidden = false;
	const select = elements.find(node => node.attrs['aria-label'] === 'Diagnostic Source');
	const interval = elements.find(node => node.attrs['aria-label'] === 'Auto Refresh');
	function changeSource(value) {
		select.value = value;
		select.change();
		return page.pendingRefresh;
	}
	const clear = elements.find(node => node.children === 'Clear Temporary Log Files');
	const maintenance = elements.find(node => node.tag === 'details');
	return { page, requests, document, window, navigator, clipboard, changeSource, clear, management, maintenance, polling, interval, select };
}
