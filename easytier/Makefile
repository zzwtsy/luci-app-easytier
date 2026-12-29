# 先固定包目录，后续 include 会改变 MAKEFILE_LIST 的最后一项。
EASYTIER_PACKAGE_DIR:=$(dir $(abspath $(lastword $(MAKEFILE_LIST))))

include $(TOPDIR)/rules.mk
-include $(EASYTIER_PACKAGE_DIR)../version.mk

PKG_NAME:=easytier
PKG_VERSION:=$(or $(EASYTIER_VERSION),$(EASYTIER_DEFAULT_VERSION))
PKG_RELEASE:=1

EASYTIER_HAS_WEB:=1
# Kconfig 将每条冲突转为依赖。扫描时由 noweb 一侧声明，打包时仍双向互斥。
ifeq ($(DUMP),)
EASYTIER_CONFLICTS:=easytier-noweb
endif

include $(EASYTIER_PACKAGE_DIR)common.mk

$(eval $(call BuildPackage,$(PKG_NAME)))
