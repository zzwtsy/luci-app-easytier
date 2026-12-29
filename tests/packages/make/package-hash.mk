ROOT:=$(abspath $(dir $(lastword $(MAKEFILE_LIST)))/../../..)
include $(ROOT)/version.mk

PKG_VERSION?=$(EASYTIER_VERSION)
PKG_SOURCE:=easytier-linux-$(APP_ARCH)-v$(PKG_VERSION).zip
APP_ARCH?=aarch64
ARCH:=
EASYTIER_COMMON_DIR:=$(ROOT)/easytier/

include $(ROOT)/easytier/common.mk

.PHONY: check
check:
	@printf '%s\n' "$(PKG_HASH)" | grep -Eq '^[[:xdigit:]]{64}$$' || \
		{ echo "Invalid SHA256 for $(PKG_SOURCE)" >&2; exit 1; }
