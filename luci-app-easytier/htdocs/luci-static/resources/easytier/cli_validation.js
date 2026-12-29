'use strict';
'require baseclass';
'require validation';
'require easytier.settings as settings';

// Core 接受网络地址，不能用带主机位的接口地址作为 DHCP 初始网段。
function validSubnet(value, ipv6) {
	var match = /^([^/\s]+)\/(0|[1-9]\d{0,2})$/.exec(value);
	if (!match)
		return false;
	var address = ipv6 ? validation.parseIPv6(match[1]) : validation.parseIPv4(match[1]);
	var prefix = +match[2];
	if (!address || prefix > (ipv6 ? 126 : 30))
		return false;
	if (ipv6) {
		var ula = prefix >= 7 && (address[0] & 0xfe00) === 0xfc00;
		var global = prefix >= 3 && (address[0] & 0xe000) === 0x2000;
		if (!ula && !global)
			return false;
	}
	else if (address.join('.') !== match[1])
		return false;
	var width = ipv6 ? 16 : 8;
	return address.every(function(word, i) {
		var hostBits = Math.min(width, Math.max(0, (i + 1) * width - prefix));
		return word % (2 ** hostBits) === 0;
	});
}

function validDerpName(value) {
	var name = (value || '').trim();
	var length = Array.from(name).length;
	return length >= 3 && length <= 64 && !/^(default|easytier|mesh|network|test|vpn)$/i.test(name);
}

function validDerpSecret(value) {
	if (!value || new window.TextEncoder().encode(value).length < 16)
		return false;
	// 与 Core 一致，按 UTF-8 字节计长度，按 Unicode 字符划分类别。
	var classes = new Set();
	for (var c of value)
		classes.add(/\p{Lowercase}/u.test(c) ? 'a' : /\p{Uppercase}/u.test(c) ? 'A' : /\p{Number}/u.test(c) ? '0' : '*');
	return classes.size >= 2;
}

function validDerpPeer(value) {
	return value.startsWith('derp://') && settings.validHostPort(value.slice(7));
}

function validDerpMap(value) {
	if (/^\/[^\x00-\x1f\x7f]+$/.test(value))
		return true;
	var match = /^https?:\/\/([^/?#\s\\]+)(?:[/?][^\s#\\]*)?$/.exec(value);
	return !!match && settings.validHostPort(match[1]);
}

function derpConflict(args) {
	return args.some(function(arg, i) {
		if (arg === '--disable-encryption' || arg === '-u')
			return args[i + 1] !== 'false';
		if (arg === '--secure-mode' || arg === '--enable-encryption')
			return args[i + 1] === 'false';
		return /^--credential(?:[=\s]|$)/.test(arg) ||
			/^--(?:secure-mode|enable-encryption)[=\s]false$/.test(arg) ||
			/^(?:--disable-encryption[=\s]|-u=?\s*)true$/.test(arg);
	});
}

// 只将带“空格 + #”备注的规则转成 TOML，原有 URL 仍交给 Core 解析。
function validForward(value) {
	if (!value.includes(' #'))
		return true;
	var match = /^(tcp|udp):\/\/([^/ ]+)\/([^/ ]+) +#(.+)$/.exec(value);
	if (!match || !match[4].trim() || /[\x00-\x1f\x7f]/.test(value))
		return false;
	return [match[2], match[3]].every(function(endpoint) {
		return /^(?:\[[^\]]+\]|[0-9.]+):/.test(endpoint) && settings.validHostPort(endpoint, true);
	});
}

function validLabels(name, allowUnderscore) {
	return name.length <= 253 && name.split('.').every(function(label) {
		return label.length <= 63 && /^[a-zA-Z0-9_-]+$/.test(label) &&
			!/^-|-$/.test(label) && (allowUnderscore || !label.includes('_'));
	});
}

function validZone(value) {
	return validLabels(value.replace(/\.$/, ''), false);
}

function validRecord(value) {
	var match = /^([^ ]+) +(A|AAAA|CNAME) +([^ ]+)$/.exec(value);
	if (!match || (match[1] !== '@' && !validLabels(match[1], true)))
		return false;
	var target = match[3];
	if (match[2] === 'CNAME')
		return target === '@' || validLabels(target.replace(/\.$/, ''), true);
	if (match[2] === 'AAAA')
		return /^[\da-f:.]+$/i.test(target) && !!validation.parseIPv6(target);
	var ip = validation.parseIPv4(target);
	return !!ip && ip.join('.') === target;
}

// 同名的 A、AAAA 可以共存。CNAME 不能与同名的其他记录共存。
function recordConflict(records) {
	var owners = new Set(), aliases = new Set(), seen = new Set();
	return records.some(function(record) {
		if (!validRecord(record))
			return false;
		var [name, type, value] = record.toLowerCase().split(/ +/);
		var key = name + ' ' + type + ' ' + (type === 'aaaa' ? validation.parseIPv6(value).join(':') : value);
		if (seen.has(key) || aliases.has(name) || (type === 'cname' && owners.has(name)))
			return true;
		owners.add(name);
		seen.add(key);
		if (type === 'cname')
			aliases.add(name);
		return false;
	});
}

function configArgument(arg) {
	return /^(?:-c|--config-(?:file|dir)(?:[=\s]|$)|--disable-env-parsing[=\s])/.test(arg);
}

return baseclass.extend({
	validSubnet: validSubnet,
	validDerpName: validDerpName,
	validDerpSecret: validDerpSecret,
	validDerpPeer: validDerpPeer,
	validDerpMap: validDerpMap,
	derpConflict: derpConflict,
	validForward: validForward,
	validZone: validZone,
	validRecord: validRecord,
	recordConflict: recordConflict,
	configArgument: configArgument
});
