#!/bin/sh
# The runtime suite exercises the installer. Here we only observe dispatch.
install_upload() {
	printf '%s\0' "$@" >> upload.argv
	success "Upload dispatched"
}
