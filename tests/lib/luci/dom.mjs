export function text(node) {
	if (Array.isArray(node)) return node.map(text).join('');
	return typeof node === 'string' ? node : text(node?.children ?? '');
}

function descendants(node) {
	if (Array.isArray(node)) return node.flatMap(descendants);
	if (!node?.tag) return [];
	return [node, ...descendants(node.children)];
}

// Model the LuCI E() call and the focus changes caused by replacing a subtree.
export function createDom() {
	const document = { hidden: false, activeElement: null };
	const elements = [];
	function E(tag, attrs = {}, children) {
		const classes = new Set(attrs.class?.split(' '));
		const node = {
			tag, attrs, children, style: {}, value: attrs.value ?? '', files: [],
			classList: {
				add: name => classes.add(name),
				remove: name => classes.delete(name),
				contains: name => classes.has(name)
			},
			get firstElementChild() { return Array.isArray(this.children) ? this.children[0] : this.children; },
			get lastElementChild() { return Array.isArray(this.children) ? this.children.at(-1) : this.children; },
			get hash() { return this.href; },
			get textContent() { return text(this); },
			set textContent(value) { this.children = value; },
			setAttribute(key, value) { attrs[key] = String(value); },
			getAttribute(key) { return attrs[key] ?? null; },
			removeAttribute(key) { delete attrs[key]; delete this[key]; },
			contains(other) { return !!other && descendants(this).includes(other); },
			querySelectorAll(tag) { return descendants(this.children).filter(child => child.tag === tag); },
			appendChild(child) { (this.children ??= []).push(child); },
			addEventListener(name, fn) { this[name] = fn; },
			click() { return attrs.click({ currentTarget: this }); },
			focus() { document.activeElement = this; }
		};
		elements.push(node);
		return node;
	}
	const dom = {
		content(target, value) {
			if (target.contains(document.activeElement)) document.activeElement = null;
			target.children = value;
		}
	};
	return { document, elements, E, dom };
}
