$(eval $(Package/$(PKG_NAME)))

.PHONY: check
check:
	@printf '%s|%s\n' '$(CONFLICTS)' '$(filter !%,$(DEPENDS))'
