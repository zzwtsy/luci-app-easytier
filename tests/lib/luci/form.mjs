import assert from 'node:assert/strict';
import { createDom } from './dom.mjs';

// Capture a single anonymous LuCI section. Rendering is deferred so a test can
// inspect the declarations or exercise the real settings.prepare() wrapper.
export function createForm() {
	const { E } = createDom();
	const tabs = {}, fields = {}, groups = {};
	const root = E('div');
	root.querySelectorAll = selector => selector === '[data-tab]' ? Object.values(tabs) : [];
	const section = {
		render: () => root,
		formvalue(sectionId, key) { return fields[key].formvalue(sectionId); },
		tab(id, title, description) {
			assert.ok(!tabs[id], 'duplicate tab ' + id);
			tabs[id] = {
				title, description, keys: [],
				addEventListener(name, callback) { this[name] = callback; },
				querySelectorAll() { return this.keys.map(name => fields[name]); }
			};
		},
		taboption(tab, type, key) {
			assert.ok(tabs[tab], tab);
			assert.ok(!fields[key], 'duplicate field ' + key);
			tabs[tab].keys.push(key);
			return fields[key] = {
				tab, type, default: type === form.Flag ? '0' : undefined, rmempty: true, retain: false,
				dataset: { name: key }, querySelector: () => null,
				before(group) { groups[key] = group; },
				dependencies: [],
				depends(master, value) {
					this.dependencies.push(typeof master === 'string' ? { [master]: value } : master);
				},
				cfgvalue() { return this.saved; },
				formvalue(sectionId) {
					assert.equal(sectionId, 'main');
					return this.input ?? this.saved ?? this.default;
				},
				choices: [],
				value(key) { this.choices.push(key); },
				cbid: () => key
			};
		}
	};
	const form = {
		Flag: 'flag', Value: 'value', ListValue: 'list', MultiValue: 'multi',
		DynamicList: 'dynamic', DummyValue: 'dummy', Button: 'button', TypedSection: 'section',
		Map: class {
			constructor(config) { this.config = config; }
			section(type, name) {
				assert.equal(type, form.TypedSection);
				assert.equal(name, 'easytier');
				assert.equal(section.map, undefined);
				section.map = this;
				return section;
			}
			render() { return section; }
		}
	};
	return { form, tabs, fields, groups, section, E };
}
