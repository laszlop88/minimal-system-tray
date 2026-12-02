# SPDX-License-Identifier: GPL-3.0-or-later
#
# Development commands for Minimal System Tray. See docs/development.md.

UUID        := minimal-system-tray@laszlop88.github.io
INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
BUILD_DIR   := build
STAGE_DIR   := $(BUILD_DIR)/$(UUID)

# Single source of truth for what ships in the extension (ADR 0007).
# install, pack and the README's manual install all use exactly this list.
# Add schemas/ here once the extension ships a GSettings schema.
RUNTIME_FILES := metadata.json extension.js stylesheet.css stylesheet-dark.css stylesheet-light.css logger.js src

# Hard time limits so a hung test fails fast instead of blocking (or blocking a commit).
TEST_TIMEOUT        := 60
INTEGRATION_TIMEOUT := 90

.PHONY: help lint test test-dbus check check-package test-integration nested stage install uninstall pack clean

help:
	@echo "make lint              ESLint over the whole repository"
	@echo "make test              Unit tests (Node, no GNOME Shell needed)"
	@echo "make test-dbus         D-Bus tests in an isolated dbus-run-session"
	@echo "make check             lint + test + test-dbus + check-package (required before every commit)"
	@echo "make check-package     Build the ZIP and check it holds exactly the runtime files"
	@echo "make test-integration  Headless nested GNOME Shell integration tests"
	@echo "make nested            Interactive nested GNOME Shell (needs mutter-devkit)"
	@echo "make install           Copy the extension into $(INSTALL_DIR)"
	@echo "make uninstall         Remove the installed extension"
	@echo "make pack              Build $(BUILD_DIR)/$(UUID).shell-extension.zip"
	@echo "make clean             Remove build output"

node_modules: package.json
	npm install
	@touch node_modules

lint: node_modules
	npx eslint .

test:
	timeout $(TEST_TIMEOUT) node --test --experimental-test-coverage "tests/unit/**/*.test.js"

test-dbus:
	GIO_USE_VFS=local timeout $(TEST_TIMEOUT) dbus-run-session -- gjs -m tests/dbus/run.js

check: lint test test-dbus check-package

ZIP := $(BUILD_DIR)/$(UUID).shell-extension.zip

check-package: pack
	tools/check-package.sh "$(ZIP)" $(RUNTIME_FILES)

test-integration: pack
	timeout $(INTEGRATION_TIMEOUT) tools/run-integration.sh "$(ZIP)"

nested: install
	tools/run-nested-shell.sh

# Copy exactly RUNTIME_FILES into the staging directory, without placeholders.
stage:
	rm -rf "$(STAGE_DIR)"
	mkdir -p "$(STAGE_DIR)"
	cp -r $(RUNTIME_FILES) "$(STAGE_DIR)/"
	find "$(STAGE_DIR)" -name .gitkeep -delete
	find "$(STAGE_DIR)" -type d -empty -delete
	mkdir -p "$(STAGE_DIR)"

install: stage
	rm -rf "$(INSTALL_DIR)"
	mkdir -p "$(dir $(INSTALL_DIR))"
	cp -r "$(STAGE_DIR)" "$(INSTALL_DIR)"
	@echo "Installed to $(INSTALL_DIR)"
	@echo "On Wayland, log out and back in, then: gnome-extensions enable $(UUID)"

uninstall:
	rm -rf "$(INSTALL_DIR)"
	@echo "Removed $(INSTALL_DIR)"

pack: stage
	cd "$(STAGE_DIR)" && gnome-extensions pack --force --out-dir=.. \
		$(foreach f,$(filter-out metadata.json extension.js stylesheet.css,$(RUNTIME_FILES)),$(if $(wildcard $(STAGE_DIR)/$(f)),--extra-source=$(f)))
	@echo "Built $(ZIP)"

clean:
	rm -rf "$(BUILD_DIR)" coverage
