import { readFileSync } from 'node:fs';

const share = new URL('../../../luci-app-easytier/root/usr/share/', import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, share), 'utf8'));

export const menu = read('luci/menu.d/luci-app-easytier.json');
export const acl = read('rpcd/acl.d/luci-app-easytier.json');
