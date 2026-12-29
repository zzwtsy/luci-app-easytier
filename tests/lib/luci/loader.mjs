import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const resources = new URL('../../../luci-app-easytier/htdocs/luci-static/resources/', import.meta.url);

// Only scan consecutive LuCI directives and comments at the start of a module.
export function* requiredModules(source) {
	const header = /\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/|(['"])([^'"\n]*)\1\s*;?)/gy;
	for (const [, , directive] of source.matchAll(header)) {
		if (directive === undefined || /^use[ \t]+strict$/.test(directive)) continue;
		const match = /^require[ \t]+([\w.]+)(?:[ \t]+as[ \t]+(\w+))?$/.exec(directive);
		if (!match) break;
		const [, name, alias] = match;
		yield [name, alias ?? name.replaceAll('.', '_')];
	}
}

// Each view has its own LuCI session. Only browser/LuCI globals enter the VM.
// A require alias is a function parameter, never visible in sibling modules.
export function createLoader(mocks = {}) {
	const context = vm.createContext({ _: value => value });
	for (const name of ['_', 'E', 'L', 'document', 'window', 'navigator', 'FormData', 'XMLHttpRequest'])
		if (name in mocks) context[name] = mocks[name];
	vm.runInContext('String.prototype.format = function(...args) { return this.replace(/%s/g, () => args.shift()); };', context);
	const native = { baseclass: { extend: value => value }, view: { extend: value => value }, fs: {}, ui: {} };
	const cache = new Map();

	function load(path) {
		if (cache.has(path)) return cache.get(path);
		const source = readFileSync(new URL(path + '.js', resources), 'utf8');
		const aliases = [];
		const imports = [];
		for (const [name, alias] of requiredModules(source)) {
			aliases.push(alias);
			const dependency = name.startsWith('easytier.') ? load(name.replaceAll('.', '/')) : mocks[name] ?? native[name];
			if (!dependency) throw new Error(path + ' requires an unmocked LuCI module: ' + name);
			imports.push(dependency);
		}
		const factory = vm.compileFunction(source, aliases, { parsingContext: context, filename: path + '.js' });
		const exported = Object.assign(factory(...imports), mocks[path.replaceAll('/', '.')]);
		cache.set(path, exported);
		return exported;
	}
	return load;
}

export function loadModule(path, mocks) {
	return createLoader(mocks)(path);
}
