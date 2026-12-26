//! MusicMotion 桌面壳：加载前端 dist，并通过 Rust midir 暴露 MIDI 端口给前端。
//! 与前端 src/midi/io.ts 的约定：
//!   midi_list() -> { inputs: [{id,name}], outputs: [{id,name}] }
//!   midi_open_input{ id }  -> 收到消息时向前端 emit 事件 "midi-message" (number[])
//!   midi_close_input / midi_open_output{ id } / midi_send{ bytes } / midi_close_output

use std::sync::Mutex;

use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
struct MidiState {
    input: Mutex<Option<MidiInputConnection<()>>>,
    output: Mutex<Option<MidiOutputConnection>>,
}

#[derive(Serialize)]
struct PortInfo {
    id: String,
    name: String,
}

#[derive(Serialize)]
struct MidiPorts {
    inputs: Vec<PortInfo>,
    outputs: Vec<PortInfo>,
}

/// 端口 id 直接编码“方向 + 序号”，打开时重新枚举保证顺序一致。
fn parse_index(id: &str, prefix: &str) -> Result<usize, String> {
    id.strip_prefix(prefix)
        .and_then(|s| s.parse::<usize>().ok())
        .ok_or_else(|| format!("无效的端口 id：{id}"))
}

#[tauri::command]
fn midi_list() -> Result<MidiPorts, String> {
    let mut input = MidiInput::new("MusicMotion-list-in").map_err(|e| e.to_string())?;
    input.ignore(Ignore::None);
    let inputs = input
        .ports()
        .iter()
        .enumerate()
        .map(|(i, p)| PortInfo {
            id: format!("in:{i}"),
            name: input.port_name(p).unwrap_or_else(|_| "MIDI 输入".into()),
        })
        .collect();

    let output = MidiOutput::new("MusicMotion-list-out").map_err(|e| e.to_string())?;
    let outputs = output
        .ports()
        .iter()
        .enumerate()
        .map(|(i, p)| PortInfo {
            id: format!("out:{i}"),
            name: output.port_name(p).unwrap_or_else(|_| "MIDI 输出".into()),
        })
        .collect();

    Ok(MidiPorts { inputs, outputs })
}

#[tauri::command]
fn midi_open_input(id: String, app: AppHandle, state: State<'_, MidiState>) -> Result<String, String> {
    let idx = parse_index(&id, "in:")?;
    let mut input = MidiInput::new("MusicMotion-in").map_err(|e| e.to_string())?;
    input.ignore(Ignore::None);
    let ports = input.ports();
    let port = ports.get(idx).ok_or_else(|| format!("找不到 MIDI 输入端口：{id}"))?;
    let name = input.port_name(port).unwrap_or_else(|_| "MIDI 输入".into());

    // 先关掉旧连接，释放设备
    *state.input.lock().map_err(|e| e.to_string())? = None;

    let conn = input
        .connect(
            port,
            "MusicMotion-in",
            move |_stamp, msg, _| {
                let _ = app.emit("midi-message", msg.to_vec());
            },
            (),
        )
        .map_err(|e| format!("打开 MIDI 输入失败：{e}（端口可能被其他程序占用或驱动异常；请拔插键盘后重试，或先用电脑键盘弹奏）"))?;
    *state.input.lock().map_err(|e| e.to_string())? = Some(conn);
    Ok(name)
}

#[tauri::command]
fn midi_close_input(state: State<'_, MidiState>) -> Result<(), String> {
    *state.input.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

#[tauri::command]
fn midi_open_output(id: String, state: State<'_, MidiState>) -> Result<String, String> {
    let idx = parse_index(&id, "out:")?;
    let output = MidiOutput::new("MusicMotion-out").map_err(|e| e.to_string())?;
    let ports = output.ports();
    let port = ports.get(idx).ok_or_else(|| format!("找不到 MIDI 输出端口：{id}"))?;
    let name = output.port_name(port).unwrap_or_else(|_| "MIDI 输出".into());

    let mut guard = state.output.lock().map_err(|e| e.to_string())?;
    if let Some(old) = guard.take() {
        let _ = old.close();
    }
    let conn = output
        .connect(port, "MusicMotion-out")
        .map_err(|e| format!("打开 MIDI 输出失败：{e}"))?;
    *guard = Some(conn);
    Ok(name)
}

#[tauri::command]
fn midi_send(bytes: Vec<u8>, state: State<'_, MidiState>) -> Result<(), String> {
    let mut guard = state.output.lock().map_err(|e| e.to_string())?;
    if let Some(out) = guard.as_mut() {
        out.send(&bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn midi_close_output(state: State<'_, MidiState>) -> Result<(), String> {
    let mut guard = state.output.lock().map_err(|e| e.to_string())?;
    if let Some(out) = guard.take() {
        let _ = out.close();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(MidiState::default())
        .invoke_handler(tauri::generate_handler![
            midi_list,
            midi_open_input,
            midi_close_input,
            midi_open_output,
            midi_send,
            midi_close_output
        ])
        .run(tauri::generate_context!())
        .expect("MusicMotion 启动失败");
}