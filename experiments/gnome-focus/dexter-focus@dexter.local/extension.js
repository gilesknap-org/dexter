import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const xml = `<node><interface name="org.dexter.Focus">
    <method name="List"><arg type="s" direction="out"/></method>
    <method name="Activate"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
    <method name="Minimize"><arg type="u" direction="in"/></method>
</interface></node>`;

export default class FocusProbe {
    enable() {
        const bus = GLib.getenv("DEXTER_TEST_BUS");
        if (!bus || bus !== GLib.getenv("DBUS_SESSION_BUS_ADDRESS") ||
            GLib.getenv("WAYLAND_DISPLAY") !== "dexter-test")
            throw Error("Run only in the isolated test session");
        // Headless Mutter starts without a keyboard seat. No keys are sent.
        const seat = global.stage.context.get_backend().get_default_seat();
        this.keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this.bus = Gio.DBusExportedObject.wrapJSObject(xml, this);
        this.bus.export(Gio.DBus.session, '/org/dexter/Focus');
    }

    disable() {
        this.bus?.unexport();
        this.keyboard = null;
        this.bus = null;
    }

    windows() {
        const workspace = global.workspace_manager.get_active_workspace();
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, workspace)
            .filter(w => w.located_on_workspace(workspace) && !w.is_skip_taskbar());
    }

    List() {
        return JSON.stringify(this.windows().map(w => ({
            id: w.get_stable_sequence(), title: w.get_title(), app: w.get_wm_class(),
            focused: w.has_focus(), minimized: w.minimized,
        })));
    }

    Activate(id) {
        const target = this.windows().find(w => w.get_stable_sequence() === id);
        if (!target)
            return false;
        Main.overview.hide();
        Main.activateWindow(target, global.get_current_time());
        return true;
    }

    Minimize(id) {
        this.windows().find(w => w.get_stable_sequence() === id)?.minimize();
    }
}
