#!/bin/sh
# The runtime suite exercises the installer. Here we only observe dispatch.
lock_install() { return 0; }
install_upload() {
	printf '%s\0' "$@" >> upload.argv
	success "Upload dispatched"
}
