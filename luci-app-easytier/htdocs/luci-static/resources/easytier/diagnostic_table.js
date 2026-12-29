'use strict';
'require baseclass';
'require easytier.peers as peerData';

var detailLabels = {
	id: _('Node ID'), cidr: 'CIDR', nat_type: _('NAT Type'), tunnel_proto: _('Protocol'),
	version: _('Version'), rx_bytes: _('Received'), tx_bytes: _('Sent'),
	instance_name: _('Instance Name'), instance_id: _('Instance ID'),
	next_hop_ipv4: _('Next Hop IP'), next_hop_lat: _('Next Hop Latency (ms)'),
	path_latency: _('Path Latency (ms)'),
	next_hop_ipv4_lat_first: _('Latency First') + ' · ' + _('Next Hop IP'),
	next_hop_hostname_lat_first: _('Latency First') + ' · ' + _('Next Hop'),
	path_len_lat_first: _('Latency First') + ' · ' + _('Hops'),
	path_latency_lat_first: _('Latency First') + ' · ' + _('Path Latency (ms)')
};

function fieldText(value) {
	if (value == null || value === '')
		return '-';
	return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function rowDetails(row, name, visible, expanded) {
	// 新版 CLI 增加的字段也放入详情，避免在主表格里横向堆叠。
	var lines = Object.keys(row).filter(function(key) { return !visible.includes(key); }).map(function(key) {
		var label = typeof detailLabels[key] === 'string' ? detailLabels[key] : key;
		return label + '  ' + fieldText(row[key]);
	});
	if (!lines.length)
		return '-';
	var id = JSON.stringify([row.instance_id, row.id ?? (row.ipv4 || row.cidr || name)]);
	var details = E('details', {}, [
		E('summary', { 'data-et-row': id, 'aria-label': _('Details for %s').format(name) }, _('Details')),
		E('pre', {}, [lines.join('\n')])
	]);
	details.open = expanded.has(id);
	details.addEventListener('toggle', function() {
		if (details.open)
			expanded.add(id);
		else
			expanded.delete(id);
	});
	return details;
}

function peerRows(rows, query, sort) {
	query = query.trim().toLowerCase();
	var peers = rows.map(function(row) {
		return { data: row, summary: peerData.peerSummary(row) };
	});
	if (query)
		peers = peers.filter(function(peer) {
			return Object.values(peer.data).concat(peer.summary.connection).some(function(value) {
				return fieldText(value).toLowerCase().includes(query);
			});
		});
	if (sort) {
		var descending = sort[0] === '-';
		var key = descending ? sort.slice(1) : sort;
		peers.sort(function(a, b) {
			var x = a.summary[key], y = b.summary[key];
			if (key === 'latency' || key === 'loss') {
				x = parseFloat(x);
				y = parseFloat(y);
				if (isNaN(x) || isNaN(y))
					return Number(isNaN(x)) - Number(isNaN(y));
				return descending ? y - x : x - y;
			}
			return x.localeCompare(y, undefined, { numeric: true });
		});
	}
	return peers;
}

function renderTable(rows, source, query, sort, expanded) {
	var peers = source === 'peer';
	var label = peers ? _('Peers') : _('Routes');
	var headings = peers
		? [_('Node'), _('Virtual IP'), _('Connection'), _('Latency'), _('Packet Loss'), _('Details')]
		: [_('Node'), _('Virtual IP'), _('Proxy Subnets'), _('Next Hop'), _('Hops'), _('Details')];
	var visible = peers
		? ['hostname', 'ipv4', 'cost', 'lat_ms', 'loss_rate']
		: ['hostname', 'ipv4', 'proxy_cidrs', 'next_hop_hostname', 'path_len'];
	var items = peers ? peerRows(rows, query, sort) : rows;
	if (!items.length)
		return E('p', { role: 'status', tabindex: -1 }, [_('No matching nodes.')]);
	var sortColumn = peers ? ['name', 'ip', 'connection', 'latency', 'loss'].indexOf(sort.replace(/^-/, '')) : -1;
	// 窄屏上节点表按行排列为网格，显式保留列标题和表格语义。
	return E('div', { class: 'et-scroll', tabindex: 0, role: 'region', 'aria-label': label }, [
		E('table', { class: peers ? 'et-peer-table' : null, role: 'table', 'aria-label': label }, [
			E('thead', { role: 'rowgroup' }, [E('tr', { role: 'row' }, headings.map(function(heading, index) {
				var attrs = { scope: 'col', role: 'columnheader' };
				if (index === sortColumn)
					attrs['aria-sort'] = sort[0] === '-' ? 'descending' : 'ascending';
				return E('th', attrs, [heading]);
			}))]),
			E('tbody', { role: 'rowgroup' }, items.map(function(item) {
				var row = peers ? item.data : item;
				var peer = item.summary;
				var values = peers ? [peer.name, peer.ip, peer.connection, peer.latency, peer.loss]
					: visible.map(function(key) { return fieldText(row[key]); });
				values.push(rowDetails(row, values[0], visible, expanded));
				return E('tr', { role: 'row' }, values.map(function(value, index) {
					return E('td', { role: 'cell', 'data-label': headings[index] }, [value]);
				}));
			}))
		])
	]);
}

return baseclass.extend({
	render: renderTable
});
