pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import QtQuick.Shapes
import EchoMusic.PluginSdk 1.0

EchoPluginPage {
    id: root
    readonly property bool dark: plugin.dark
    readonly property bool compact: width < 680
    readonly property bool tiny: width < 510
    readonly property bool shortView: height < 470
    readonly property int gutter: tiny ? 12 : compact ? 18 : 24
    readonly property color paper: dark ? "#18181a" : "#fafbfc"
    readonly property color surface: dark ? "#232326" : "#ffffff"
    readonly property color soft: dark ? "#2b2b30" : "#eceff4"
    readonly property color ink: dark ? "#f6f6f8" : "#191c23"
    readonly property color muted: dark ? "#adafb9" : "#646b79"
    readonly property color rule: dark ? "#343539" : "#e2e5eb"
    readonly property color accent: plugin.accent
    readonly property color activeInk: blend(accent, dark ? "#ffffff" : "#000000", dark ? 0.26 : 0.15)
    readonly property bool brightAccent: accent.g > 0.67 || accent.hslLightness > 0.73
    readonly property color primaryInk: brightAccent ? "#101725" : "#ffffff"
    readonly property color primaryFill: !brightAccent && accent.hslLightness > 0.54 ? Qt.darker(accent, 1.2) : accent
    readonly property color danger: dark ? "#ff8989" : "#bc383e"
    readonly property color success: dark ? "#61d6ae" : "#127753"
    readonly property color amber: dark ? "#ecc07b" : "#986017"
    readonly property var dataState: plugin.ui.state || ({})
    readonly property var player: plugin.player
    readonly property bool available: !!(player.hasTrack && player.snapshot.track && player.snapshot.track.hash)
    readonly property var formats: ["歌手 - 歌名", "歌名 - 歌手", "仅歌名"]
    readonly property var formatKeys: ["artist-title", "title-artist", "title"]
    readonly property var qualities: ["标准 128K", "高品 320K", "无损 FLAC", "自动"]
    readonly property var qualityKeys: ["standard", "higher", "flac", "automatic"]
    readonly property int qualityIndex: Math.max(0, qualityKeys.indexOf(dataState.quality || "higher"))
    property bool history: false
    property bool batch: false
    property bool busy: false
    property string message: ""
    property var selected: []
    property var visibleIds: []
    property var byId: ({})
    property int countHistory: 0
    property int countFailed: 0
    property bool canPauseAll: false
    property bool canResumeAll: false

    function blend(a: color, b: color, t: real): color {
        return Qt.rgba(a.r*(1-t)+b.r*t, a.g*(1-t)+b.g*t, a.b*(1-t)+b.b*t, 1)
    }
    function faded(c: color, a: real): color { return Qt.rgba(c.r,c.g,c.b,a) }
    function bytes(n) {
        n = Math.max(0, Number(n) || 0)
        if (n < 1024) return Math.round(n) + " B"
        if (n < 1048576) return (n / 1024).toFixed(1) + " KB"
        return (n / 1048576).toFixed(1) + " MB"
    }
    function ended(t) { return ["completed","canceled","failed","interrupted"].indexOf(t.state) >= 0 }
    function taskColor(t) {
        if (t.state === "completed") return success
        if (t.state === "failed") return danger
        if (t.state === "paused" || t.state === "interrupted") return amber
        return t.state === "downloading" ? activeInk : muted
    }
    function label(t) {
        var names = {queued:"排队中",resolving:"获取音源",starting:"创建任务",connecting:"连接中",
                     downloading:"下载中",paused:"已暂停",verifying:"校验中",committing:"保存中",
                     completed:"已完成",failed:"失败",canceled:"已取消",interrupted:"已中断"}
        return names[t.state] || "等待中"
    }
    function rebuild() {
        var tasks = dataState.tasks || [], items = {}, next = [], past = 0, issues = 0
        var pause = false, resume = false
        var query = search.text.trim().toLowerCase()
        for (var i=0; i<tasks.length; i++) {
            var t = tasks[i]
            items[t.id] = t
            if (ended(t)) past++
            if (t.state === "failed" || t.state === "interrupted") issues++
            if (t.canPause) pause = true
            if (!ended(t) && t.canResume) resume = true
            if (history !== ended(t)) continue
            if (query && (t.title+" "+t.errorMessage+" "+t.stageText).toLowerCase().indexOf(query) < 0) continue
            next.push(t.id)
        }
        // Keep delegates, hover targets and scroll position intact during progress ticks.
        byId = items
        if (next.join("|") !== visibleIds.join("|")) {
            visibleIds = next
            selected = selected.filter(function(id){ return next.indexOf(id) >= 0 })
        }
        countHistory = past
        countFailed = issues
        canPauseAll = pause
        canResumeAll = resume
    }
    function switchTab(past) {
        batch = false
        selected = []
        history = past
        search.clear()
        rebuild()
        taskList.positionViewAtBeginning()
    }
    function run(name, args, callback) {
        if (busy) return
        message = ""
        var op = plugin.executeCommand("download." + name, args || {})
        if (!op) { message = "未能执行操作，请重试"; return }
        busy = true
        var done = function() {
            if (op.state < 2) return
            op.completed.disconnect(done)
            busy = false
            if (op.state === 2) {
                if (op.result && op.result.added) switchTab(false)
                if (callback) callback(op.result || {})
            } else {
                message = op.errorMessage || "操作未完成"
            }
        }
        op.completed.connect(done)
        done()
    }
    function setting(key, value) {
        var patch = {}
        patch[key] = value
        run("settings", patch)
    }
    function toggle(id) {
        var list = selected.slice()
        var i = list.indexOf(id)
        if (i < 0) list.push(id)
        else list.splice(i,1)
        selected = list
    }
    function bulk(action, all) {
        var ids = all ? [] : selected.slice()
        if (!all && !ids.length) return
        run("bulk", {action: action, ids: ids}, function(result) {
            if (!result.count) message = "当前没有可执行此操作的任务"
            selected = []
            batch = false
        })
    }
    function choosePlaylist() {
        playlistSearch.clear()
        playlistDialog.open()
        run("playlists")
    }

    property bool ready: false
    Component.onCompleted: { ready = true; rebuild(); run("refresh") }
    onDataStateChanged: if (ready) rebuild()

    readonly property var paths: ({
        download:"M12 3V15 M7 10L12 15L17 10 M4 15V19Q4 21 6 21H18Q20 21 20 19V15",
        queue:"M3 5H16M3 11H13M3 17H10 M18 10V21M14 17L18 21L22 17",
        list:"M3 5H15 M3 10H12 M3 15H9 M18 16V6L22 5 M18 16A3.5 3.5 0 1 1 11 16A3.5 3.5 0 1 1 18 16",
        tune:"M3 7H7M13 7H21M3 17H12M18 17H21 M13 7A3 3 0 1 1 7 7A3 3 0 1 1 13 7 M18 17A3 3 0 1 1 12 17A3 3 0 1 1 18 17",
        folder:"M3 18V6Q3 4 5 4H10L13 7H19Q21 7 21 9V18Q21 20 19 20H5Q3 20 3 18Z M3 10H21",
        search:"M17.5 10.5A7 7 0 1 1 3.5 10.5A7 7 0 1 1 17.5 10.5 M16 16L21 21",
        refresh:"M20 10A8 8 0 1 0 19 17 M20 4V10H14",
        check:"M4 12L9.5 17.5L20 6.5",
        select:"M20 12V18Q20 21 17 21H6Q3 21 3 18V6Q3 3 6 3H15 M8 10L12 14L21 5",
        close:"M6 6L18 18M6 18L18 6", plus:"M5 12H19M12 5V19", minus:"M5 12H19",
        pause:"M8 5V19 M16 5V19", resume:"M6 4L20 12L6 20Z",
        trash:"M3 6H21M9 3H15 M5 6L6 19Q6 21 8 21H16Q18 21 18 19L19 6M10 10V17M14 10V17",
        music:"M10 17V6L20 4V15 M10 17A3.5 3.5 0 1 1 3 17A3.5 3.5 0 1 1 10 17 M20 15A3.5 3.5 0 1 1 13 15A3.5 3.5 0 1 1 20 15",
        arrow:"M9 5L16 12L9 19", wave:"M3 10V14M7.5 6V18M12 3V21M16.5 8V16M21 10V14",
        history:"M4 10A8.5 8.5 0 1 1 5.5 17 M4 4V10H10 M12 7V12L16 14",
        cloud:"M6 17C0 17 0 8 6 8C7 1 18 1 18 8C24 8 24 17 18 17 M12 11V22M8 18L12 22L16 18"
    })
    component Glyph: Item {
        id: glyph
        property string symbol
        property color tint: root.muted
        property int size: 18
        implicitWidth: size
        implicitHeight: size
        layer.enabled: GraphicsInfo.api === GraphicsInfo.Software
        Shape {
            width: 24; height: 24; scale: glyph.size / 24
            transformOrigin: Item.TopLeft
            ShapePath {
                strokeColor: glyph.tint; fillColor: "transparent"
                strokeWidth: glyph.symbol === "pause" ? 3 : 1.85
                capStyle: ShapePath.RoundCap
                joinStyle: ShapePath.RoundJoin
                PathSvg { path: root.paths[glyph.symbol] || "" }
            }
        }
    }
    component Txt: Text {
        color: root.ink
        font.family: root.plugin.font.family
        font.pixelSize: 13
        textFormat: Text.PlainText
        elide: Text.ElideRight
        verticalAlignment: Text.AlignVCenter
    }
    component ActionBtn: Button {
        id: ctrl
        property string symbol: ""
        property string hint: ""
        property bool primary: false
        property bool plain: false
        property bool small: false
        property color tone: primary ? root.primaryInk : root.ink
        property int side: small ? 30 : 36
        enabled: !root.busy
        hoverEnabled: true
        implicitHeight: side
        implicitWidth: text.length ? contentItem.implicitWidth + (small ? 18 : 26) : side
        padding: 0
        opacity: enabled ? 1 : 0.45
        Accessible.name: text || hint
        ToolTip.visible: hovered && hint.length > 0
        ToolTip.text: hint
        ToolTip.delay: 400
        contentItem: Item {
            implicitWidth: btnLine.implicitWidth
            Row {
                id: btnLine
                anchors.centerIn: parent
                spacing: 6
                Glyph {
                    anchors.verticalCenter: parent.verticalCenter
                    visible: ctrl.symbol !== ""
                    symbol: ctrl.symbol; tint: ctrl.tone
                    size: ctrl.small ? 16 : 18
                }
                Txt {
                    visible: ctrl.text !== ""
                    text: ctrl.text; color: ctrl.tone
                    font.pixelSize: ctrl.small ? 12 : 13
                    font.weight: ctrl.primary ? Font.DemiBold : Font.Medium
                }
            }
        }
        background: Rectangle {
            radius: ctrl.small ? 7 : 9
            color: ctrl.primary ? (ctrl.down ? Qt.darker(root.primaryFill, 1.15) : ctrl.hovered ? Qt.lighter(root.primaryFill, 1.08) : root.primaryFill)
                 : ctrl.down ? root.faded(ctrl.tone, 0.15) : ctrl.hovered ? root.faded(ctrl.tone, 0.09)
                 : ctrl.plain ? "transparent" : root.surface
            border.color: ctrl.visualFocus ? root.activeInk : ctrl.plain || ctrl.primary ? "transparent" : root.rule
            Behavior on color { ColorAnimation { duration: 100 } }
        }
    }
    component FindField: TextField {
        id: field
        implicitHeight: 32
        font.family: root.plugin.font.family
        font.pixelSize: 12
        color: root.ink
        leftPadding: 32; rightPadding: text.length ? 30 : 8
        selectByMouse: true
        selectionColor: root.accent
        placeholderTextColor: root.muted
        background: Rectangle {
            radius: 8
            color: root.dark ? root.surface : root.soft
            border.color: field.activeFocus ? root.activeInk : "transparent"
        }
        Glyph { x: 10; anchors.verticalCenter: parent.verticalCenter; size: 15; symbol: "search" }
        ActionBtn {
            visible: field.text.length > 0
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            small: true; plain: true; symbol: "close"; hint: "清空搜索"
            onClicked: field.clear()
        }
    }
    component Rule: Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: root.rule }


    component SectionTab: AbstractButton {
        id: tab
        property bool past: false
        readonly property bool chosen: root.history === past
        hoverEnabled: true
        implicitWidth: tabContent.implicitWidth
        implicitHeight: 42
        onClicked: root.switchTab(past)
        contentItem: Row {
            id: tabContent
            spacing: 6
            Txt {
                anchors.verticalCenter: parent.verticalCenter
                text: tab.text
                color: tab.chosen || tab.hovered ? root.ink : root.muted
                font.pixelSize: 15
                font.weight: tab.chosen ? Font.DemiBold : Font.Normal
            }
            Rectangle {
                anchors.verticalCenter: parent.verticalCenter
                height: 19; width: Math.max(21, badge.implicitWidth + 12); radius: 6
                color: tab.chosen ? root.faded(root.accent,0.16) : root.soft
                Txt {
                    id: badge; anchors.centerIn: parent
                    font.pixelSize: 11; font.weight: Font.DemiBold
                    text: tab.past ? root.countHistory : root.dataState.activeCount || 0
                    color: tab.chosen ? root.activeInk : root.muted
                }
            }
            Rectangle {
                visible: tab.past && root.countFailed > 0
                width: 6; height: 6; radius: 3; color: root.danger
                anchors.verticalCenter: parent.verticalCenter
            }
        }
        background: Item {
            Rectangle {
                visible: tab.chosen || tab.visualFocus
                width: parent.width; height: 3; radius: 1.5
                anchors.bottom: parent.bottom
                color: root.accent
            }
        }
    }

    Rectangle { anchors.fill: parent; color: root.paper }
    ColumnLayout {
        anchors.fill: parent
        anchors.leftMargin: root.gutter; anchors.rightMargin: root.gutter
        anchors.topMargin: root.shortView ? 6 : 14
        anchors.bottomMargin: 4
        spacing: 0

        RowLayout {
            Layout.fillWidth: true
            spacing: root.tiny ? 5 : 9
            Txt {
                text: "音乐下载"
                font.pixelSize: root.tiny ? 20 : 24
                font.weight: Font.Bold
            }
            Item { Layout.fillWidth: true }
            ActionBtn {
                symbol: "queue"; text: root.tiny ? "" : "导入播放队列"
                hint: "下载播放队列中的歌曲"
                onClicked: root.run("queue")
            }
            ActionBtn {
                symbol: "list"; text: root.tiny ? "" : "我的歌单"
                hint: "从酷狗歌单批量下载"
                onClicked: root.choosePlaylist()
            }
            ActionBtn {
                symbol: "tune"; hint: "下载设置"; text: root.compact ? "" : "下载设置"
                onClicked: options.open()
            }
        }

        Rectangle {
            id: nowPanel
            Layout.fillWidth: true
            Layout.topMargin: root.shortView ? 8 : 18
            Layout.bottomMargin: root.shortView ? 5 : 14
            Layout.preferredHeight: root.shortView ? 80 : root.compact ? 100 : 120
            radius: 15
            color: root.blend(root.surface, root.accent, root.dark ? 0.12 : 0.085)
            border.color: root.faded(root.accent, 0.12)
            Canvas {
                // Static waveform printed into the right side of the record sleeve.
                anchors.fill: parent; anchors.margins: 1
                readonly property color lineColor: root.accent
                onLineColorChanged: requestPaint()
                onWidthChanged: requestPaint()
                onHeightChanged: requestPaint()
                onPaint: {
                    var ctx = getContext("2d")
                    ctx.reset()
                    var fade = ctx.createLinearGradient(width*0.28,0,width,0)
                    fade.addColorStop(0,root.faded(lineColor,0))
                    fade.addColorStop(0.42,root.faded(lineColor,0.28))
                    fade.addColorStop(0.62,root.faded(lineColor,0.40))
                    fade.addColorStop(0.83,root.faded(lineColor,0.13))
                    fade.addColorStop(1,root.faded(lineColor,0.20))
                    ctx.strokeStyle = fade
                    ctx.lineWidth = 0.95
                    ctx.beginPath()
                    ctx.roundedRect(0,0,width,height,14,14)
                    ctx.clip()
                    for (var i=0; i<30; i++) {
                        var k = i/29
                        ctx.beginPath()
                        ctx.moveTo(width*0.22,height*(0.82-k*0.10))
                        ctx.bezierCurveTo(width*0.51,height*(1.23-k*0.38),width*0.49,height*(-0.39+k*1.45),width*0.70,height*(0.56+k*0.27))
                        ctx.bezierCurveTo(width*0.85,height*(1.30-k*0.86),width*0.87,height*(0.20-k*0.58),width*1.05,height*(0.74-k*0.87))
                        ctx.stroke()
                    }
                }
            }
            RowLayout {
                anchors.fill: parent
                anchors.margins: root.shortView ? 11 : root.compact ? 14 : 18
                spacing: root.tiny ? 9 : 16
                Item {
                    id: sleeve
                    visible: root.width >= 400
                    Layout.fillHeight: true
                    Layout.preferredWidth: Math.floor(height*1.27)
                    Rectangle {
                        height: parent.height-4; width: height
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        radius: height/2; color: "#141722"; border.color: "#454956"
                        Repeater {
                            model: 6
                            delegate: Rectangle {
                                required property int index
                                anchors.centerIn: parent
                                width: parent.width * (0.90-index*0.09); height: width; radius: width/2
                                color: "transparent"; border.color: "#3b404d"
                            }
                        }
                        Rectangle {
                            anchors.centerIn: parent; width: parent.width * 0.4; height: width
                            radius: width/2; color: root.accent
                        }
                    }
                    Rectangle {
                        width: height; height: parent.height; radius: 9
                        gradient: Gradient {
                            GradientStop { position: 0; color: root.blend(root.accent, "#86d8ff", 0.5) }
                            GradientStop { position: 1; color: root.blend(root.accent, "#142651", 0.55) }
                        }
                        Glyph { anchors.centerIn: parent; size: parent.height*0.48; symbol: "music"; tint: "white" }
                        Image {
                            anchors.fill: parent
                            asynchronous: true; mipmap: true
                            source: root.player.hasTrack ? root.player.coverUrl : ""
                            sourceSize.width: 180; sourceSize.height: 180
                            fillMode: Image.PreserveAspectCrop
                            visible: status === Image.Ready
                            clip: true
                        }
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true; spacing: root.shortView ? 1 : 4
                    RowLayout {
                        spacing: 5; visible: !root.shortView
                        Glyph { symbol: "wave"; tint: root.activeInk; size: 15 }
                        Txt {
                            text: root.player.playing ? "正在播放" : "当前歌曲"
                            font.pixelSize: 12; font.weight: Font.DemiBold; color: root.activeInk
                        }
                    }
                    Txt {
                        Layout.fillWidth: true
                        text: root.player.title || "尚未选择歌曲"
                        font.pixelSize: root.compact ? 16 : 20
                        font.weight: Font.Bold
                    }
                    Txt {
                        Layout.fillWidth: true; font.pixelSize: 12; color: root.muted
                        text: root.player.hasTrack ? (root.player.artist || "未知歌手") : "播放一首歌，或从歌单导入"
                    }
                }
                ColumnLayout {
                    spacing: 2
                    ActionBtn {
                        Layout.alignment: Qt.AlignHCenter
                        symbol: "download"; primary: true
                        text: root.tiny ? "下载" : "下载当前歌曲"
                        enabled: !root.busy && root.available
                        hint: root.available ? "" : "请选择有可用音源的歌曲"
                        onClicked: root.run("current")
                    }
                    ActionBtn {
                        Layout.alignment: Qt.AlignHCenter
                        small: true; plain: true; side: 23
                        tone: root.ink; hint: "更改默认音质"
                        text: root.qualities[root.qualityIndex]
                        onClicked: options.open()
                    }
                }
            }
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: root.tiny ? 6 : 12
            SectionTab { text: "下载中" }
            SectionTab { text: root.tiny ? "历史" : "下载历史"; past: true }
            Item { Layout.fillWidth: true }
            FindField {
                id: search
                Layout.preferredWidth: root.compact ? 132 : 184
                Layout.minimumWidth: 42
                placeholderText: "搜索下载任务"
                onTextChanged: if (root.ready) root.rebuild()
            }
            ActionBtn {
                small: true; plain: true; symbol: root.batch ? "close" : "select"
                hint: root.batch ? "退出批量" : "批量管理"
                text: root.compact ? "" : root.batch ? "退出批量" : "批量管理"
                tone: root.batch ? root.activeInk : root.muted
                onClicked: { root.batch = !root.batch; root.selected = [] }
            }
            ActionBtn {
                visible: !root.tiny
                small: true; plain: true; symbol: "refresh"; hint: "刷新下载记录"; tone: root.muted
                onClicked: root.run("refresh")
            }
        }
        Rule {}

        RowLayout {
            Layout.fillWidth: true; Layout.topMargin: 6; Layout.bottomMargin: 6
            visible: root.batch; spacing: 3
            ActionBtn {
                small: true; text: root.selected.length === root.visibleIds.length && root.selected.length ? "取消全选" : "全选"
                onClicked: root.selected = root.selected.length === root.visibleIds.length ? [] : root.visibleIds.slice()
            }
            Txt { Layout.fillWidth: true; text: "已选 " + root.selected.length; color: root.muted; font.pixelSize: 12 }
            Repeater {
                model: root.history ? [["继续","resume"],["重试","retry"],["移除","remove"]] : [["暂停","pause"],["继续","resume"],["取消","cancel"]]
                delegate: ActionBtn {
                    required property var modelData
                    text: modelData[0]; small: true
                    enabled: root.selected.length > 0 && !root.busy
                    onClicked: root.bulk(modelData[1],false)
                }
            }
        }
        RowLayout {
            visible: root.message !== "" || root.dataState.hiddenCount > 0
            Layout.fillWidth: true
            Txt {
                Layout.fillWidth: true; font.pixelSize: 12; wrapMode: Text.Wrap; maximumLineCount: 2
                color: root.message ? root.danger : root.muted
                text: root.message || "只显示最近 600 项，另有 " + root.dataState.hiddenCount + " 项"
            }
            ActionBtn { visible: !!root.message; small: true; plain: true; symbol: "close"; hint: "关闭提示"; onClicked: root.message = "" }
        }


        Item {
            Layout.fillHeight: true; Layout.fillWidth: true; clip: true
            ListView {
                id: taskList
                anchors.fill: parent
                topMargin: 5; bottomMargin: 5
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
                model: root.visibleIds
                delegate: Rectangle {
                    id: row
                    required property string modelData
                    readonly property var t: root.byId[modelData] || ({})
                    readonly property bool marked: root.selected.indexOf(modelData) >= 0
                    readonly property color tone: root.taskColor(t)
                    readonly property real progress: t.totalBytes ? Math.min(1, t.receivedBytes / t.totalBytes) : 0
                    width: taskList.width
                    height: root.history ? 68 : 78
                    radius: 9
                    color: marked ? root.faded(root.accent,0.10) : hover.hovered ? root.faded(root.ink,0.045) : "transparent"
                    HoverHandler { id: hover }
                    TapHandler { enabled: root.batch; onTapped: root.toggle(row.modelData) }
                    ToolTip.visible: hover.hovered && (row.t.errorMessage || row.t.stageText || "").length > 0
                    ToolTip.delay: 800
                    ToolTip.text: row.t.errorMessage || row.t.stageText || ""
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: 8; anchors.rightMargin: 9
                        spacing: root.tiny ? 6 : 12
                        Rectangle {
                            visible: root.batch
                            implicitWidth: 17; implicitHeight: 17; radius: 5
                            border.color: row.marked ? root.accent : root.muted
                            color: row.marked ? root.accent : "transparent"
                            Glyph { visible: row.marked; anchors.centerIn: parent; symbol: "check"; tint: root.primaryInk; size: 14 }
                        }
                        Rectangle {
                            visible: !root.tiny
                            implicitWidth: 40; implicitHeight: 40; radius: 10
                            color: root.faded(row.tone,0.12)
                            Glyph {
                                anchors.centerIn: parent; size: 21; tint: row.tone
                                symbol: row.t.state === "downloading" ? "wave" : row.t.state === "completed" ? "check" : "music"
                            }
                        }
                        ColumnLayout {
                            Layout.fillWidth: true; spacing: 6
                            RowLayout {
                                Layout.fillWidth: true; spacing: 9
                                Txt {
                                    Layout.fillWidth: true
                                    text: row.t.title || ""
                                    font.pixelSize: 14; font.weight: Font.DemiBold
                                }
                                Txt {
                                    visible: row.t.state === "downloading" && row.t.bytesPerSecond > 0 && !root.tiny
                                    color: root.muted; font.pixelSize: 12
                                    text: root.bytes(row.t.bytesPerSecond) + "/s"
                                }
                                Txt {
                                    text: row.t.state === "downloading" && row.t.totalBytes > 0
                                          ? Math.floor(100*row.progress) + "%" : root.label(row.t)
                                    color: row.tone; font.pixelSize: 12; font.weight: Font.DemiBold
                                }
                            }
                            Rectangle {
                                Layout.fillWidth: true; implicitHeight: 4; radius: 2
                                visible: !root.ended(row.t); color: root.soft
                                Rectangle {
                                    height: parent.height; radius: 2; width: parent.width*row.progress
                                    color: row.t.state === "paused" ? root.amber : root.accent
                                    Behavior on width { NumberAnimation { duration: 150 } }
                                }
                            }
                            RowLayout {
                                Layout.fillWidth: true
                                Txt {
                                    Layout.fillWidth: true; color: row.t.errorMessage ? root.danger : root.muted
                                    font.pixelSize: 12
                                    text: row.t.errorMessage || row.t.stageText ||
                                          (row.t.totalBytes > 0 ? root.bytes(row.t.receivedBytes) + " / " + root.bytes(row.t.totalBytes)
                                                               : row.t.receivedBytes ? root.bytes(row.t.receivedBytes) : "等待传输")
                                }
                                Txt {
                                    visible: !root.tiny && (row.t.state === "completed" || row.t.state === "downloading" && row.t.remainingSeconds > 0)
                                    text: row.t.state === "completed" ? root.bytes(row.t.receivedBytes)
                                         : "剩余 " + (row.t.remainingSeconds >= 60 ? Math.ceil(row.t.remainingSeconds / 60) + " 分钟" : Math.ceil(row.t.remainingSeconds) + " 秒")
                                    color: root.muted; font.pixelSize: 11
                                }
                            }
                        }
                        RowLayout {
                            visible: !root.batch
                            spacing: 3
                            ActionBtn {
                                visible: !!(row.t.canPause || row.t.canResume || row.t.canRetry)
                                symbol: row.t.canPause ? "pause" : row.t.canResume ? "resume" : "refresh"
                                hint: row.t.canPause ? "暂停" : row.t.canResume ? "继续" : "重新下载"
                                small: true
                                onClicked: root.run("action",{id: row.modelData, action: row.t.canPause ? "pause" : row.t.canResume ? "resume" : "retry"})
                            }
                            ActionBtn {
                                small: true; plain: true
                                symbol: root.ended(row.t) ? "trash" : "close"
                                hint: root.ended(row.t)
                                      ? (root.dataState.deleteLocalOnRemove ? "移除记录并删除本地文件" : "移除记录，保留文件")
                                      : "取消下载"
                                tone: hovered ? root.danger : root.muted
                                onClicked: {
                                    if (root.ended(row.t) || !row.t.native) root.run("remove",{id: row.modelData})
                                    else root.run("action",{id: row.modelData, action:"cancel"})
                                }
                            }
                        }
                    }
                }
            }
            ColumnLayout {
                id: empty
                anchors.centerIn: parent
                width: parent.width
                visible: !taskList.count
                spacing: 7
                Item {
                    Layout.alignment: Qt.AlignHCenter
                    implicitWidth: 192; implicitHeight: 70
                    visible: empty.parent.height > 178
                    Row {
                        anchors.centerIn: parent
                        spacing: 5
                        Repeater {
                            model: [6,13,22,12,28,36,16,46,30,53,20,35,46,16,36,28,14,22,12,6]
                            delegate: Rectangle {
                                required property int modelData
                                required property int index
                                anchors.verticalCenter: parent.verticalCenter
                                width: 3; radius: 1.5; height: modelData
                                color: root.faded(root.accent,0.42-Math.abs(index-9.5)*0.035)
                            }
                        }
                    }
                    Rectangle {
                        anchors.centerIn: parent
                        width: 64; height: 64; radius: 32
                        color: root.blend(root.paper,root.accent,0.12)
                        Glyph {
                            anchors.centerIn: parent; size: 32; tint: root.activeInk
                            symbol: search.text ? "search" : root.history ? "history" : "cloud"
                        }
                    }
                }
                Txt {
                    Layout.alignment: Qt.AlignHCenter
                    text: search.text ? "没有匹配的任务" : root.history ? "暂无下载记录"
                          : root.countHistory ? "队列已处理完毕" : "暂无下载任务"
                    font.pixelSize: 16; font.weight: Font.DemiBold
                }
                Txt {
                    Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter
                    visible: empty.parent.height > 64
                    font.pixelSize: 12; color: root.muted
                    text: search.text ? "试试其他歌名或歌手" : root.history ? "已结束的任务会显示在这里"
                         : root.countFailed ? root.countFailed + " 首歌曲需要重试或继续"
                         : root.countHistory ? "已完成 " + (root.dataState.completedCount || 0) + " 首歌曲"
                         : "从上方添加歌曲，或右键歌曲选择「下载到本地」"
                }
                ActionBtn {
                    Layout.alignment: Qt.AlignHCenter; Layout.topMargin: 5
                    visible: empty.parent.height > 124 && (!!search.text || !root.history)
                    text: search.text ? "清空搜索" : root.countHistory ? "查看下载历史"
                          : !root.dataState.directoryReady ? "选择下载目录" : "从歌单添加"
                    small: true; tone: root.activeInk
                    onClicked: {
                        if (search.text) search.clear()
                        else if (root.countHistory) root.switchTab(true)
                        else if (!root.dataState.directoryReady) root.run("chooseDirectory")
                        else root.choosePlaylist()
                    }
                }
            }
        }
        Rule {}
        RowLayout {
            Layout.fillWidth: true; Layout.preferredHeight: 46; spacing: 6
            Glyph { symbol: "folder"; size: 17 }
            Txt {
                id: destination
                Layout.fillWidth: true; font.pixelSize: 12; color: root.muted
                text: root.dataState.directoryReady ? root.dataState.directoryLabel || "已授权目录" : "尚未设置下载目录"
                elide: Text.ElideMiddle
                HoverHandler { id: folderHover }
                ToolTip.visible: folderHover.hovered && destination.truncated
                ToolTip.text: destination.text
            }
            ActionBtn {
                small: true; plain: true; tone: root.activeInk
                text: root.dataState.directoryReady ? "更改" : "选择目录"
                onClicked: root.run("chooseDirectory")
            }
            Txt {
                visible: !root.compact && root.dataState.totalSpeed > 0
                text: "↓  " + root.bytes(root.dataState.totalSpeed) + "/s"; font.pixelSize: 12
                color: root.activeInk
            }
            ActionBtn {
                visible: !root.history && root.canPauseAll; small: true
                text: root.tiny ? "" : "全部暂停"; symbol: "pause"; hint: "全部暂停"
                onClicked: root.bulk("pause",true)
            }
            ActionBtn {
                visible: !root.history && root.canResumeAll; small: true
                text: root.tiny ? "" : "全部继续"; symbol: "resume"; hint: "全部继续"
                onClicked: root.bulk("resume",true)
            }
            ActionBtn {
                visible: root.history && root.dataState.completedCount > 0; small: true
                text: "清空已完成"; onClicked: confirmClear.open()
            }
        }
    }


    component Sheet: Popup {
        id: sheet
        modal: true; focus: true
        anchors.centerIn: Overlay.overlay
        width: Math.min(root.width - 16, 464)
        height: Math.min(root.height - 12, 480)
        padding: root.tiny ? 14 : 22
        closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
        Overlay.modal: Rectangle { color: "#70060912" }
        background: Rectangle {
            radius: 17; color: root.surface
            border.color: root.rule
        }
    }
    component Choices: Rectangle {
        id: group
        required property var labels
        required property int current
        signal picked(int idx)
        Layout.fillWidth: true; implicitHeight: 38; color: root.soft; radius: 9
        RowLayout {
            anchors.fill: parent; anchors.margins: 3; spacing: 2
            Repeater {
                model: group.labels
                delegate: AbstractButton {
                    id: choice
                    required property int index
                    required property string modelData
                    readonly property bool chosen: group.current === index
                    Layout.fillWidth: true; Layout.preferredWidth: 1; Layout.fillHeight: true
                    hoverEnabled: true
                    text: modelData; enabled: !root.busy
                    background: Rectangle {
                        color: choice.chosen ? root.surface : choice.hovered ? root.faded(root.ink,0.04) : "transparent"
                        radius: 7; border.color: choice.visualFocus ? root.accent : "transparent"
                    }
                    contentItem: Txt {
                        text: choice.text
                        horizontalAlignment: Text.AlignHCenter
                        font.pixelSize: group.width < 335 ? 11 : 12
                        font.weight: choice.chosen ? Font.DemiBold : Font.Normal
                        color: choice.chosen ? root.activeInk : root.muted
                    }
                    onClicked: group.picked(index)
                }
            }
        }
    }
    component ToggleLine: AbstractButton {
        id: toggle
        required property string field
        readonly property bool on: !!root.dataState[field]
        Layout.fillWidth: true; implicitHeight: 35
        enabled: !root.busy; hoverEnabled: true
        contentItem: RowLayout {
            Txt { Layout.fillWidth: true; text: toggle.text }
            Rectangle {
                implicitWidth: 36; implicitHeight: 21; radius: 11
                color: toggle.on ? root.accent : root.blend(root.surface,root.muted,0.42)
                border.color: toggle.visualFocus || toggle.hovered ? root.activeInk : "transparent"
                Rectangle {
                    width: 15; height: 15; radius: 8; y: 3
                    x: toggle.on ? 18 : 3; color: "white"
                    Behavior on x { NumberAnimation { duration: 110; easing.type: Easing.OutCubic } }
                }
            }
        }
        onClicked: root.setting(field,!on)
    }
    Sheet {
        id: options
        height: Math.min(root.height - 12, 442)
        contentItem: ColumnLayout {
            spacing: 10
            RowLayout {
                Layout.fillWidth: true
                Txt { Layout.fillWidth: true; text: "下载设置"; font.pixelSize: 19; font.weight: Font.Bold }
                ActionBtn { small: true; symbol: "close"; hint: "关闭"; plain: true; enabled: true; onClicked: options.close() }
            }
            Flickable {
                id: prefsScroll
                Layout.fillWidth: true; Layout.fillHeight: true
                contentWidth: width; contentHeight: prefList.implicitHeight
                boundsBehavior: Flickable.StopAtBounds; clip: true
                ScrollBar.vertical: ScrollBar {}
                ColumnLayout {
                    id: prefList; width: prefsScroll.width - 8; spacing: 5
                    Txt { text: "默认音质"; font.weight: Font.DemiBold }
                    Choices {
                        labels: root.qualities; current: root.qualityIndex
                        onPicked: idx => root.setting("quality", root.qualityKeys[idx])
                    }
                    Txt { text: "所选音质不可用时，自动尝试较低音质。"; color: root.muted; font.pixelSize: 11 }
                    Txt { Layout.topMargin: 8; text: "文件命名"; font.weight: Font.DemiBold }
                    Choices {
                        labels: root.formats; current: root.formatKeys.indexOf(root.dataState.nameFormat || "artist-title")
                        onPicked: idx => root.setting("nameFormat",root.formatKeys[idx])
                    }
                    Rule { Layout.topMargin: 9; Layout.bottomMargin: 2 }
                    ToggleLine { text: "导出 LRC 歌词（含可用翻译）"; field: "writeLyrics" }
                    ToggleLine { text: "另存歌曲封面"; field: "saveCover" }
                    ToggleLine { text: "按歌单创建子文件夹"; field: "playlistSubfolder" }
                    ToggleLine { text: "跳过已存在的歌曲"; field: "skipExisting" }
                    ToggleLine { text: "移除记录时同时删除本地文件"; field: "deleteLocalOnRemove" }
                    Txt {
                        Layout.fillWidth: true
                        text: "开启后会删除音频及同名 LRC、封面；默认关闭。"
                        color: root.muted; font.pixelSize: 11; wrapMode: Text.Wrap
                    }
                    RowLayout {
                        Layout.fillWidth: true; spacing: 8
                        readonly property int limit: root.dataState.maxConcurrent || 2
                        Txt { Layout.fillWidth: true; text: "同时下载数" }
                        ActionBtn {
                            symbol: "minus"; hint: "减少"; small: true
                            enabled: !root.busy && parent.limit > 1
                            onClicked: root.setting("maxConcurrent",parent.limit-1)
                        }
                        Txt { text: parent.limit; font.weight: Font.DemiBold }
                        ActionBtn {
                            symbol: "plus"; hint: "增加"; small: true
                            enabled: !root.busy && parent.limit < 4
                            onClicked: root.setting("maxConcurrent",parent.limit+1)
                        }
                    }
                    Txt { Layout.fillWidth: true; visible: !!root.message; text: root.message; color: root.danger; wrapMode: Text.Wrap }
                }
            }
        }
    }

    Sheet {
        id: playlistDialog
        width: Math.min(root.width - 16, 544)
        contentItem: ColumnLayout {
            spacing: 12
            RowLayout {
                Layout.fillWidth: true
                Txt { Layout.fillWidth: true; text: "我的歌单"; font.pixelSize: 19; font.weight: Font.Bold }
                ActionBtn { small: true; plain: true; symbol: "refresh"; hint: "刷新歌单"; onClicked: root.run("playlists") }
                ActionBtn { small: true; plain: true; symbol: "close"; hint: "关闭"; enabled: true; onClicked: playlistDialog.close() }
            }
            FindField { id: playlistSearch; Layout.fillWidth: true; placeholderText: "搜索歌单" }
            ListView {
                id: playlistList
                Layout.fillWidth: true; Layout.fillHeight: true; clip: true
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: ScrollBar {}
                model: (root.dataState.playlists || []).filter(function(p) {
                    return p.title.toLowerCase().indexOf(playlistSearch.text.toLowerCase().trim()) >= 0
                })
                delegate: RowLayout {
                    id: playlist
                    required property var modelData
                    width: playlistList.width - 8; height: 60; spacing: 12
                    Rectangle {
                        implicitWidth: 40; implicitHeight: 40; radius: 8; color: root.faded(root.accent,0.12)
                        Glyph { anchors.centerIn: parent; symbol: "list"; size: 22; tint: root.activeInk }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true; spacing: 3
                        Txt { Layout.fillWidth: true; text: playlist.modelData.title; font.weight: Font.DemiBold }
                        Txt { text: playlist.modelData.count + " 首"; font.pixelSize: 12; color: root.muted }
                    }
                    ActionBtn {
                        symbol: "download"; text: "下载"; small: true; tone: root.activeInk
                        onClicked: { playlistDialog.close(); root.run("playlist",{id:playlist.modelData.id}) }
                    }
                }
                Txt {
                    visible: !playlistList.count
                    anchors.centerIn: parent; width: parent.width
                    horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; color: root.muted
                    text: root.dataState.playlistLoading ? "正在读取歌单…" : root.message || (playlistSearch.text ? "没有匹配的歌单" : "没有可用歌单，请确认酷狗账号已登录")
                }
            }
        }
    }
    Sheet {
        id: confirmClear
        width: Math.min(root.width - 16,380); height: 188
        contentItem: ColumnLayout {
            Txt { text: "清空已完成记录？"; font.pixelSize: 18; font.weight: Font.Bold }
            Txt {
                Layout.fillWidth: true; wrapMode: Text.Wrap; color: root.muted
                text: root.dataState.deleteLocalOnRemove
                    ? "将同时删除已完成歌曲的本地音频、同名 LRC 和封面，且无法恢复。"
                    : "只移除已完成的记录，不会删除本地音乐文件。"
            }
            RowLayout {
                Item { Layout.fillWidth: true }
                ActionBtn { text: "取消"; onClicked: confirmClear.close() }
                ActionBtn { text: "清空记录"; primary: true; onClicked: { confirmClear.close(); root.run("clearHistory") } }
            }
        }
    }
}


