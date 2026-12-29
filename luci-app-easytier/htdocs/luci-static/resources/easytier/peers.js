'use strict';
'require baseclass';

function isRow(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// CLI 可以返回直接数组、具名数组或每个实例一组的结果。
function extractRows(value, source) {
	if (isRow(value)) {
		var key = source === 'route' ? 'routes' : 'peers';
		value = value[key] ?? value.result ?? value.data;
	}
	if (!Array.isArray(value) || !value.every(isRow))
		return null;
	// 部分实例失败时交由诊断页回退到原始输出，避免将错误信息计为节点。
	if (value.some(function(item) { return 'result' in item || 'error' in item; })) {
		if (!value.every(function(item) {
			return item.instance_id != null && Array.isArray(item.result) && item.result.every(isRow);
		}))
			return null;
		return value.flatMap(function(item) {
			return item.result.map(function(row) {
				return Object.assign({ instance_id: item.instance_id, instance_name: item.instance_name }, row);
			});
		});
	}
	return value;
}

function peerSummary(row) {
	function field(value, unit) {
		if (typeof value !== 'string' && typeof value !== 'number')
			return '';
		var text = String(value).trim();
		if (!text || text === '-' || text === '*')
			return '';
		return unit && /^\d+(\.\d+)?$/.test(text) ? text + unit : text;
	}
	var connection = field(row.cost);
	switch (connection.toLowerCase()) {
	case 'local': connection = _('Local'); break;
	case 'p2p': connection = _('Direct'); break;
	case 'relay': connection = _('Relay'); break;
	case 'ring': connection = _('Internal link (ring)'); break;
	}
	return {
		name: field(row.hostname) || field(row.name) || field(row.id) || '—',
		ip: field(row.ipv4) || field(row.cidr) || field(row.ipv6) || '—',
		connection: connection || '—',
		latency: field(row.lat_ms, ' ms') || '—',
		loss: field(row.loss_rate, '%') || '—'
	};
}

// EasyTier 2.7.2 的 ring 连接指向本机内部节点，诊断页仍需显示这条记录。
function isRemotePeer(row) {
	var cost = typeof row.cost === 'string' ? row.cost.trim().toLowerCase() : '';
	return cost !== 'local' && cost !== 'ring';
}

return baseclass.extend({
	extractRows: extractRows,
	isRemotePeer: isRemotePeer,
	peerSummary: peerSummary
});
