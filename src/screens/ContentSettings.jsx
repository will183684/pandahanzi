import { useState, useRef, useEffect, useMemo } from "react";
import { C } from "../theme";
import { Card, BigButton, ConfirmDialog } from "../components/ui";
import { supabase, getSharedAudioByHanzi, getWordAudios } from "../supabaseClient";
import { pickRecorderMime, toPlayableBlob, extFor } from "../recordingFormat";
import { playSequence, stopAudio } from "../audio";
import { wordsFor } from "../wordExamples";
import QuizBankEditor from "./QuizBankEditor";

/* ===================================================================
   本课内容设置 —— 编辑本班当前这节课：
   逐字改拼音 / 配表情 / 录音 / 增删字，外加词语和句子。
   所有改动只落在本班的副本上，不影响课程库。
   =================================================================== */
/* 早期的录音是直接把音频塞进 data: URL 存库的，那种放不出来（学生端
   会退回机器音）。库里还剩几条这样的旧数据。它们在界面上要显示成
   「失效，请重录」—— 原来显示「📻 滕老师」，老师看着像好好的，
   不会去重录，字就一直是机器音。重录一次就自动换成正常的文件地址。 */
const playable = (u) => !!u && /^https?:/.test(String(u));

export default function ContentSettings({
  lesson, lessonNo, chars, charsFor, curriculum,
  onOpenPicker, onSaveLesson, onSaveChars, onCompleteLesson, onBack, pushToast, busy,
  /* editMode：从「课程编辑」进来的，只改内容 —— 藏掉「换一课 / 完成本课」
     这些会动排课状态的按钮。

     libraryMode：从「课程库」直接进来的，这一课还没布置给任何班。
     录音和词语句子照常改（录音本来就是全站共用的，词句存在课程库那张表里），
     但字表是只读的 —— 那是 1200 字的总表，一改就影响所有班级的所有课，
     库里也没开写权限。要加字删字改拼音，去「课程编辑」改本班自己那份。 */
  editMode = false,
  libraryMode = false,
}) {
  const [title, setTitle] = useState("");
  const [vocabStr, setVocabStr] = useState("");
  const [sentence, setSentence] = useState("");
  const [rows, setRows] = useState([]);
  const [dirty, setDirty] = useState(false);

  /* 播种表单的时机：字表确实属于当前这节课（charsFor === lesson.id），
     且还没为这节课播种过。
     —— chars 是异步到的：换课时 lesson 先更新、chars 还是上一课的，
        只看 lesson.id 会把旧字表灌进表单。charsFor 由 App 维护，标明
        手上这份 chars 属于哪节课。
     —— 播种一次之后不再重置，免得 realtime 刷新打断老师输入。 */
  const loadedFor = useRef(null);
  useEffect(() => {
    if (!lesson) { loadedFor.current = null; return; }
    if (charsFor !== lesson.id) return;
    if (loadedFor.current === lesson.id) return;
    const list = chars || [];
    loadedFor.current = lesson.id;
    setTitle(lesson.title || "");
    setVocabStr((lesson.vocab || []).join(" "));
    setSentence(lesson.sentence || "");
    setRows(list.map((c) => ({
      hanzi: c.hanzi, pinyin: c.pinyin || "", emoji: c.emoji || "",
      audio_url: playable(c.audio_url) ? c.audio_url : null,
      audio_by: playable(c.audio_url) ? (c.audio_by || null) : null,
      stale: !!c.audio_url && !playable(c.audio_url),
    })));
    setDirty(false);
  }, [lesson, chars, charsFor]);

  /* ---------------- 录音 ---------------- */
  const [recKey, setRecKey] = useState(null);   // 正在录哪一个（"row:2" / "extra:中"）
  const [pendingRec, setPendingRec] = useState(null);   // 待确认覆盖的那一行
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const previewRef = useRef(null);
  const autoStopRef = useRef(null);

  const stopTracks = () => {
    try { if (streamRef.current) streamRef.current.getTracks().forEach((tk) => tk.stop()); }
    catch (e) { /* ignore */ }
    streamRef.current = null;
  };

  const startRec = async (key, onGot) => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia ||
          typeof window.MediaRecorder === "undefined") {
        pushToast("这个浏览器/环境不支持录音 🎤"); return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const want = pickRecorderMime();
      const mr = new window.MediaRecorder(stream, want ? { mimeType: want } : undefined);
      mr.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunksRef.current.push(ev.data); };
      mr.onstop = async () => {
        const raw = new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" });
        try {
          /* 录成什么格式都收，但存进去之前统一成到处都放得出的格式 ——
             这段录音全站共用，不能只在录它的那台设备上能放。 */
          const blob = await toPlayableBlob(raw);
          const type = (blob.type || "audio/webm").split(";")[0];
          const fileName = `audio_${Date.now()}_${Math.random().toString(36).slice(2, 9)}.${extFor(type)}`;
          const { data, error } = await supabase.storage
            .from("lesson_audios")
            .upload(fileName, blob, { contentType: type });

          if (error) throw error;

          // 获取公开 URL
          const { data: urlData } = supabase.storage
            .from("lesson_audios")
            .getPublicUrl(data.path);

          onGot(urlData.publicUrl);
          setDirty(true);
          pushToast("录好了，记得点保存 ✅");
        } catch (err) {
          /* 别一律报「检查网络」—— 上传失败十有八九是 Storage 的
             权限没配（403 RLS），网络其实好好的，那句提示只会带偏。 */
          const msg = String((err && err.message) || err);
          pushToast(
            /row-level security|Unauthorized|403/i.test(msg) ? "没有上传权限，要配一下 Storage 权限 ⚠️"
              : /not found|Bucket/i.test(msg) ? "找不到录音存储空间 lesson_audios ⚠️"
              : `上传失败：${msg} ⚠️`
          );
          console.error("Audio upload failed:", err);
        }
        stopTracks();
        setRecKey(null);
      };
      recorderRef.current = mr;
      mr.start();
      setRecKey(key);
      if (autoStopRef.current) clearTimeout(autoStopRef.current);
      /* 兜底自动停，防止有人按下去就走开。原来是 3 秒 —— 一个字念下来
         已经 2 秒多，等于催着老师念完立刻点停，827 段里有 46 段是话还
         没说完就被切了。放宽到 5 秒，留得出「念完停半秒再按」的余量。 */
      autoStopRef.current = setTimeout(() => {
        try { if (mr.state === "recording") mr.stop(); } catch (e) { /* ignore */ }
      }, 5000);
    } catch (err) {
      stopTracks();
      setRecKey(null);
      pushToast("没法录音，请允许使用麦克风 🎤");
    }
  };

  /* 录完往哪儿放 */
  const setRowAudio = (i) => (url) =>
    setRows((prev) => prev.map((r, k) => (
      k === i ? { ...r, audio_url: url, audio_by: null, reRecorded: true } : r
    )));
  const setWordAudio_ = (w) => (url) =>
    setWordAudio((prev) => ({ ...prev, [w]: { audio_url: url, audio_by: null, reRecorded: true } }));
  const setExtraAudio_ = (ch) => (url) =>
    setExtraAudio((prev) => ({ ...prev, [ch]: { audio_url: url, audio_by: null, reRecorded: true } }));

  const stopRec = () => {
    if (autoStopRef.current) clearTimeout(autoStopRef.current);
    try { if (recorderRef.current && recorderRef.current.state === "recording") recorderRef.current.stop(); }
    catch (e) { setRecKey(null); }
  };

  /* 两种试听（整词一段 vs 单字拼接）用的是两套播放机制，
     切换时必须互相叫停，否则会两个声音压在一起。 */
  const stopAll = () => {
    try { if (previewRef.current) previewRef.current.pause(); } catch (e) { /* ignore */ }
    stopAudio();
  };

  const playPreview = (url) => {
    if (!url) return;
    stopAll();
    try {
      /* 每次都新建一个 Audio，不复用。
         iOS 刚录完音时音频会话还在「录音」模式，那会儿建出来的 Audio
         元素会一直被路由到听筒、几乎听不见 —— 复用它就一直是哑的。 */
      const el = new Audio();
      el.preload = "auto";
      el.playsInline = true;
      el.volume = 1;
      previewRef.current = el;
      el.onerror = () => pushToast("这段录音放不出来 ⚠️");
      el.src = url;
      const p = el.play();
      if (p && p.catch) p.catch(() => pushToast("手机静音键打开了？放不出声音 🔇"));
    } catch (e) { /* ignore */ }
  };

  useEffect(() => () => {
    if (autoStopRef.current) clearTimeout(autoStopRef.current);
    stopTracks();
  }, []);

  const vocabWords = useMemo(
    () => vocabStr.split(/\s+/).map((w) => w.trim()).filter(Boolean),
    [vocabStr]
  );

  /* 「认一认」翻到背面会给每个字一个组词，孩子点一下就念。那些词多半
     不在词语栏里（「伞」配的是「雨伞」，而本课词语是小鸟大鱼白云木门），
     老师在这一页就既看不到、也录不了 —— 「雨伞」的「雨」于是一直是机器音。
     所以把它们也算进来：下面的整词录音和「其他字」都要包含这一批。 */
  const exampleWords = useMemo(() => {
    const out = [];
    rows.forEach((r) => {
      const h = (r.hanzi || "").trim();
      if (!h) return;
      wordsFor(h, vocabWords).forEach((w) => {
        if (!vocabWords.includes(w) && !out.includes(w)) out.push(w);
      });
    });
    return out;
  }, [rows, vocabWords]);

  /* 词语和句子里可能用到别的课的字（比如本课有「午」，词语「中午」还要
     一个「中」）。那些字不在本课字表里，老师就没地方录 —— 单独列出来。
     录音是按字全局共用的，在哪一课录都一样。 */
  const extraChars = useMemo(() => {
    const inLesson = new Set(rows.map((r) => (r.hanzi || "").trim()).filter(Boolean));
    const out = [];
    (vocabStr + sentence + exampleWords.join("")).split("").forEach((ch) => {
      if (!/[\u4e00-\u9fa5]/.test(ch)) return;      // 空格标点跳过
      if (inLesson.has(ch) || out.includes(ch)) return;
      out.push(ch);
    });
    return out;
  }, [vocabStr, sentence, rows, exampleWords]);

  const [extraAudio, setExtraAudio] = useState({});   // 汉字 -> {audio_url, audio_by}

  /* 老师听到的拼接效果要和学生端一模一样 —— 同一份录音地址表 */
  const charAudioMap = useMemo(() => {
    const m = {};
    rows.forEach((r) => { if (r.hanzi && r.audio_url) m[r.hanzi] = r.audio_url; });
    Object.entries(extraAudio).forEach(([ch, v]) => { if (v && v.audio_url) m[ch] = v.audio_url; });
    return m;
  }, [rows, extraAudio]);

  const playConcat = (w) => { stopAll(); playSequence(w.split(""), charAudioMap); };


  /* 整词录音。第 31 课（L4）起「拼词语」是纯听力，孩子看不到字，
     只能靠听 —— 这时必须是老师念的整词，单字接起来没有连读和变调。 */
  const wordList = useMemo(
    () => [...vocabWords, ...exampleWords],
    [vocabWords, exampleWords]
  );
  const needWordAudio = !!(lessonNo && lessonNo >= 31);   // L4 起是纯听力
  const [wordAudio, setWordAudio] = useState({});   // 词 -> {audio_url, audio_by}
  useEffect(() => {
    const need = wordList.filter((w) => !(w in wordAudio));
    if (!need.length) return;
    let alive = true;
    getWordAudios(need).then((m) => {
      if (!alive) return;
      setWordAudio((prev) => {
        const next = { ...prev };
        need.forEach((w) => {
          const v = m.get(w);
          next[w] = v && playable(v.audio_url)
            ? { audio_url: v.audio_url, audio_by: v.teacher_name }
            : { audio_url: null, stale: !!(v && v.audio_url) };
        });
        return next;
      });
    }).catch(() => {
      if (!alive) return;
      setWordAudio((prev) => {
        const next = { ...prev };
        need.forEach((w) => { if (!(w in next)) next[w] = { audio_url: null }; });
        return next;
      });
    });
    return () => { alive = false; };
  }, [wordList, wordAudio]);

  /* 这些字已经有人录过没有？查一次共享库 */
  useEffect(() => {
    const need = extraChars.filter((ch) => !(ch in extraAudio));
    if (!need.length) return;
    let alive = true;
    getSharedAudioByHanzi(need).then((m) => {
      if (!alive) return;
      setExtraAudio((prev) => {
        const next = { ...prev };
        need.forEach((ch) => {
          const s2 = m.get(ch);
          next[ch] = s2 && playable(s2.audio_url)
            ? { audio_url: s2.audio_url, audio_by: s2.teacher_name }
            : { audio_url: null, stale: !!(s2 && s2.audio_url) };
        });
        return next;
      });
    }).catch(() => {
      /* 查失败也要占个位，否则 need 一直非空，每次渲染都重查一遍 */
      if (!alive) return;
      setExtraAudio((prev) => {
        const next = { ...prev };
        need.forEach((ch) => { if (!(ch in next)) next[ch] = { audio_url: null }; });
        return next;
      });
    });
    return () => { alive = false; };
  }, [extraChars, extraAudio]);

  /* ---------------- 字表编辑 ---------------- */
  const patchRow = (i, patch) => {
    setRows((prev) => prev.map((r, k) => (k === i ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  const removeRow = (i) => { setRows((prev) => prev.filter((_, k) => k !== i)); setDirty(true); };
  const moveRow = (i, dir) => {
    setRows((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const n = prev.slice();
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
    setDirty(true);
  };
  const addRow = () => { setRows((prev) => [...prev, { hanzi: "", pinyin: "", emoji: "", audio_url: null }]); setDirty(true); };

  const save = () => {
    const clean = rows
      .map((r) => ({ ...r, hanzi: (r.hanzi || "").trim(), pinyin: (r.pinyin || "").trim(), emoji: (r.emoji || "").trim() }))
      .filter((r) => r.hanzi);
    if (clean.length === 0) { pushToast("至少留一个字"); return; }
    const dupe = clean.map((r) => r.hanzi).find((h, i, a) => a.indexOf(h) !== i);
    if (dupe) { pushToast(`「${dupe}」重复了，请删掉一个`); return; }
    /* 额外字只有录音要存，不进本课字表。
       reRecorded 必须带出去 —— 课程库那条保存路径靠它判断「这段是刚录的
       才写库」，丢了标记整条就被跳过，界面还照样报已保存。 */
    const extras = Object.entries(extraAudio)
      .filter(([, v]) => v && v.audio_url && v.reRecorded)
      .map(([hanzi, v]) => ({ hanzi, audio_url: v.audio_url, reRecorded: true }));
    const wordAudios = Object.entries(wordAudio)
      .filter(([, v]) => v && v.audio_url && v.reRecorded)
      .map(([word, v]) => ({ word, audio_url: v.audio_url, reRecorded: true }));
    onSaveChars(clean, extras, wordAudios);
    onSaveLesson({
      title: title.trim() || lesson.title,
      vocab: vocabStr.split(/\s+/).filter(Boolean),
      sentence: sentence.trim(),
    });
    setRows(clean);
    setDirty(false);
  };

  const inputStyle = {
    minHeight: 44, padding: "8px 10px", borderRadius: 10, fontSize: 15,
    border: `2px solid ${C.border}`, background: "#fff", boxSizing: "border-box",
  };
  const labelStyle = { fontWeight: 700, fontSize: 15, marginBottom: 4, display: "block" };

  /* ---------------- 还没选课 ---------------- */
  if (!lesson) {
    return (
      <Card>
        <div style={{ textAlign: "center", padding: "24px 8px" }}>
          <div style={{ fontSize: 48 }}>📚</div>
          <h3 style={{ margin: "10px 0 6px" }}>还没安排本周课程</h3>
          <p style={{ color: "#8A8276", fontSize: 15, marginTop: 0 }}>
            从 240 节课里选一节，5 个字会自动填好（带拼音）。
          </p>
          {onOpenPicker && (
            <BigButton color={C.bamboo} onClick={onOpenPicker} style={{ marginTop: 8 }}>
              📚 去选课
            </BigButton>
          )}
        </div>
      </Card>
    );
  }

  /* 字表还在路上 —— 别渲染上一课的残留 */
  if (charsFor !== lesson.id) {
    return <Card><p style={{ color: "#9C9382", margin: 0 }}>正在加载本课字表…</p></Card>;
  }

  return (
    <Card>
      {/* 当前课头部 */}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        flexWrap: "wrap", gap: 10, marginBottom: 14,
      }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 20 }}>✏️ {lesson.title}</h3>
          <span style={{ fontSize: 13, color: "#9C9382" }}>
            {libraryMode ? "课程库　·　还没布置给班级" : (
              <>
                本班第 {lesson.seq} 次课
                {lesson.lesson_id ? "　·　来自课程库" : "　·　自建"}
                {lesson.status === "active" ? "　·　正在上 🔵" : "　·　已上过"}
              </>
            )}
          </span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {onBack && (
            <button onClick={onBack} style={{
              minHeight: 44, padding: "0 14px", borderRadius: 12, border: `2px solid ${C.border}`,
              background: "#fff", color: C.ink, fontWeight: 700, cursor: "pointer",
            }}>← 返回</button>
          )}
          {!editMode && onOpenPicker && (
            <button onClick={onOpenPicker} style={{
              minHeight: 44, padding: "0 14px", borderRadius: 12, border: `2px solid ${C.bamboo}`,
              background: "#fff", color: C.bamboo, fontWeight: 700, cursor: "pointer",
            }}>📚 换一课</button>
          )}
          {!editMode && lesson.status === "active" && onCompleteLesson && (
            <button onClick={onCompleteLesson} disabled={busy} style={{
              minHeight: 44, padding: "0 14px", borderRadius: 12, border: "none",
              background: C.gold, color: C.ink, fontWeight: 800, cursor: "pointer",
            }}>✅ 完成本课</button>
          )}
        </div>
      </div>

      {/* 改动对学生是实时生效的，只是这一课不在首页 —— 老师录完音去
          学生首页找不着，容易误以为没保存上。说清楚去哪儿找。 */}
      {editMode && lesson.status !== "active" && (
        <div style={{
          background: "#F5EFE7", border: `2px solid ${C.border}`, borderRadius: 12,
          padding: "10px 12px", marginBottom: 14, fontSize: 14, color: "#6B6356",
        }}>
          这一课已经上过了，改动马上生效。孩子在「📚 历史记录」里能找到它 ——
          首页显示的是正在上的那一课。
        </div>
      )}

      {/* 字表 */}
      <label style={labelStyle}>
        本课汉字（{rows.length} 个）
        {libraryMode && (
          <span style={{ fontWeight: 600, color: "#9C9382", fontSize: 13 }}>
            　· 字和拼音在课程库里是固定的，要改去「📚 课程编辑」改本班那份
          </span>
        )}
      </label>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
        {rows.map((r, i) => (
          <div key={i} style={{
            display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap",
            padding: 8, borderRadius: 12, border: `2px solid ${C.border}`, background: "#FFFDF8",
          }}>
            {libraryMode ? (
              /* 课程库里的字表是只读的，见顶上 libraryMode 的说明 */
              <>
                <span style={{ width: 52, fontSize: 26, fontWeight: 800, textAlign: "center" }}>{r.hanzi}</span>
                <span style={{ flex: "1 1 90px", minWidth: 80, color: "#8A8276", fontSize: 15 }}>{r.pinyin}</span>
                <span style={{ width: 60, textAlign: "center", fontSize: 20 }}>{r.emoji}</span>
              </>
            ) : (
              <>
                <input
                  value={r.hanzi}
                  onChange={(ev) => patchRow(i, { hanzi: ev.target.value })}
                  maxLength={1}
                  style={{ ...inputStyle, width: 52, fontSize: 26, fontWeight: 800, textAlign: "center", padding: 4 }}
                />
                <input
                  value={r.pinyin}
                  onChange={(ev) => patchRow(i, { pinyin: ev.target.value })}
                  placeholder="拼音"
                  style={{ ...inputStyle, flex: "1 1 90px", minWidth: 80 }}
                />
                <input
                  value={r.emoji}
                  onChange={(ev) => patchRow(i, { emoji: ev.target.value })}
                  placeholder="🖼️"
                  style={{ ...inputStyle, width: 60, textAlign: "center" }}
                />
              </>
            )}
            {/* 录音是全站共用的，一个字只有一段，重录会盖掉所有班级听到的那段。
                所以有录音时先给试听 + 「重录」，别让人一按麦克风就覆盖掉。 */}
            {recKey === `row:${i}` ? (
              <button onClick={stopRec} style={{
                minHeight: 44, padding: "0 10px", borderRadius: 10, border: "none",
                background: C.red, color: "#fff", fontWeight: 700, cursor: "pointer",
              }}>⏹ 停</button>
            ) : r.audio_url ? (
              <>
                <button onClick={() => playPreview(r.audio_url)} title="听听现在这段" style={{
                  minHeight: 44, padding: "0 12px", borderRadius: 10, border: `2px solid ${C.bamboo}`,
                  background: "#fff", cursor: "pointer", fontSize: 16,
                }}>▶️ 试听</button>
                <button onClick={() => setPendingRec({ key: `row:${i}`, ch: r.hanzi, onGot: setRowAudio(i) })} title="盖掉现在这段，重新录" style={{
                  minHeight: 44, padding: "0 10px", borderRadius: 10, border: `2px solid ${C.border}`,
                  background: "#fff", color: "#8A8276", cursor: "pointer", fontSize: 13, fontWeight: 700,
                }}>🎤 重录</button>
                <span style={{
                  fontSize: 12, color: "#8A8276", fontWeight: 600, padding: "2px 8px",
                  background: "#F5EFE7", borderRadius: 6, whiteSpace: "nowrap",
                }}>
                  {r.reRecorded ? "刚录的（未保存）" : r.audio_by ? `📻 ${r.audio_by}` : "📻 已有录音"}
                </span>
              </>
            ) : (
              <>
                <button onClick={() => startRec(`row:${i}`, setRowAudio(i))} title="录 3 秒" style={{
                  minHeight: 44, padding: "0 12px", borderRadius: 10,
                  border: `2px solid ${r.stale ? C.red : C.border}`,
                  background: "#fff", cursor: "pointer", fontSize: 15, fontWeight: 700,
                  color: r.stale ? C.red : "#8A8276",
                }}>🎤 录音</button>
                {r.stale && (
                  <span style={{ fontSize: 12, color: C.red, fontWeight: 700 }}>旧录音已失效，请重录</span>
                )}
              </>
            )}
            <span style={{ display: libraryMode ? "none" : "flex", gap: 2 }}>
              <button onClick={() => moveRow(i, -1)} disabled={i === 0} style={{
                minHeight: 44, width: 32, borderRadius: 10, border: `2px solid ${C.border}`,
                background: "#fff", cursor: i === 0 ? "not-allowed" : "pointer", opacity: i === 0 ? 0.4 : 1,
              }}>↑</button>
              <button onClick={() => moveRow(i, 1)} disabled={i === rows.length - 1} style={{
                minHeight: 44, width: 32, borderRadius: 10, border: `2px solid ${C.border}`,
                background: "#fff", cursor: i === rows.length - 1 ? "not-allowed" : "pointer",
                opacity: i === rows.length - 1 ? 0.4 : 1,
              }}>↓</button>
            </span>
            {!libraryMode && (
              <button onClick={() => removeRow(i)} style={{
                minHeight: 44, padding: "0 10px", borderRadius: 10, border: `2px solid ${C.border}`,
                background: "#fff", color: C.red, fontWeight: 700, cursor: "pointer",
              }}>删</button>
            )}
          </div>
        ))}
      </div>

      {pendingRec && (
        <ConfirmDialog
          text={
            `确定重录「${pendingRec.ch}」吗？\n\n`
            + `这个字全站只有一段录音，重录会盖掉现在这段，`
            + `所有班级的孩子听到的都会变成新录的。\n`
            + `想留着现在这段就点「不了」。`
          }
          confirmLabel="重录"
          cancelLabel="不了，留着"
          onCancel={() => setPendingRec(null)}
          onConfirm={() => { const p = pendingRec; setPendingRec(null); startRec(p.key, p.onGot); }}
        />
      )}

      {!libraryMode && (
        <button onClick={addRow} style={{
          minHeight: 48, padding: "0 16px", borderRadius: 12, border: `2px dashed ${C.bamboo}`,
          background: "#fff", color: C.bamboo, fontWeight: 800, cursor: "pointer", marginBottom: 16,
        }}>＋ 添加一个字</button>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <label style={labelStyle}>课程名称</label>
          <input style={{ ...inputStyle, width: "100%" }} value={title}
            onChange={(ev) => { setTitle(ev.target.value); setDirty(true); }} />
        </div>
        <div>
          <label style={labelStyle}>词语（空格分开，「拼词语」用）</label>
          <input style={{ ...inputStyle, width: "100%" }} value={vocabStr} placeholder="例如：山水 火山"
            onChange={(ev) => { setVocabStr(ev.target.value); setDirty(true); }} />
        </div>
        <div>
          <label style={labelStyle}>练习句子（「拼句子」「过河」用）</label>
          <input style={{ ...inputStyle, width: "100%" }} value={sentence} placeholder="例如：山上有大树"
            onChange={(ev) => { setSentence(ev.target.value); setDirty(true); }} />
        </div>

        {/* 单元小测的题库。它存在别的地方（按课号全站共用），自己保存，
            所以不跟着上面那个「保存」走，也不算进 dirty。 */}
        <QuizBankEditor
          lessonNo={lessonNo} lessonChars={rows} curriculum={curriculum} pushToast={pushToast}
        />

        {/* 整词录音。L4 起「拼词语」孩子看不到字，只能靠听，
            这时必须是老师念的整词 —— 单字接起来没有连读和变调。 */}
        {wordList.length > 0 && (
          <div style={{
            background: needWordAudio ? "#FFF1F0" : "#FFFBF2",
            border: `2px solid ${needWordAudio ? C.red + "66" : C.gold}`,
            borderRadius: 14, padding: 12,
          }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 2 }}>
              🎤 整词录音（{wordList.length} 个词）
              {needWordAudio && <span style={{ color: C.red, marginLeft: 6 }}>· 这一课必须录</span>}
            </div>
            <p style={{ fontSize: 13, color: "#8A8276", margin: "0 0 10px" }}>
              先点「🔗 听拼接」听听孩子现在听到的效果 —— 那是把单字录音一个个接起来的。
              觉得别扭（连读、变调不对）就自己念一遍整个词，学生端会优先放你录的这一段。
              {needWordAudio && <b style={{ color: C.red }}>　第 31 课起「拼词语」不给字看，孩子只能靠听，这一课必须录。</b>}
              {exampleWords.length > 0 && (
                <>　带「认一认」标的是翻卡片时给的组词，孩子点一下就念，录不录都行。</>
              )}
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {wordList.map((w) => {
                const a = wordAudio[w] || {};
                return (
                  <div key={w} style={{
                    display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap",
                    background: "#fff", border: `2px solid ${C.border}`, borderRadius: 10, padding: "6px 10px",
                  }}>
                    <span style={{ fontSize: 22, fontWeight: 800, minWidth: 64 }}>{w}</span>
                    {exampleWords.includes(w) && (
                      <span style={{
                        fontSize: 11, fontWeight: 700, color: "#8A8276", background: "#F5EFE7",
                        borderRadius: 6, padding: "2px 6px", whiteSpace: "nowrap",
                      }}>认一认</span>
                    )}
                    {/* 先让老师听见「现在是什么效果」，再决定要不要自己录 */}
                    <button onClick={() => playConcat(w)} title="单字录音接起来的效果，也就是孩子现在听到的"
                      style={{
                        minHeight: 44, padding: "0 12px", borderRadius: 10, border: `2px solid ${C.border}`,
                        background: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 700, color: "#8A8276",
                      }}>🔗 听拼接</button>
                    {recKey === `word:${w}` ? (
                      <button onClick={stopRec} style={{
                        minHeight: 44, padding: "0 10px", borderRadius: 10, border: "none",
                        background: C.red, color: "#fff", fontWeight: 700, cursor: "pointer",
                      }}>⏹ 停</button>
                    ) : a.audio_url ? (
                      <>
                        <button onClick={() => playPreview(a.audio_url)} title="你录的整词" style={{
                          minHeight: 44, padding: "0 12px", borderRadius: 10, border: `2px solid ${C.bamboo}`,
                          background: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 700, color: C.bamboo,
                        }}>▶️ 听整词</button>
                        <button
                          onClick={() => setPendingRec({ key: `word:${w}`, ch: w, onGot: setWordAudio_(w) })}
                          style={{
                            minHeight: 44, padding: "0 10px", borderRadius: 10, border: `2px solid ${C.border}`,
                            background: "#fff", color: "#8A8276", cursor: "pointer", fontSize: 13, fontWeight: 700,
                          }}>🎤 重录</button>
                        <span style={{
                          fontSize: 12, color: "#8A8276", fontWeight: 600, padding: "2px 8px",
                          background: "#F5EFE7", borderRadius: 6, whiteSpace: "nowrap",
                        }}>
                          {a.reRecorded ? "刚录的（未保存）" : a.audio_by ? `📻 ${a.audio_by}` : "📻 已有录音"}
                        </span>
                      </>
                    ) : (
                      <>
                        <button onClick={() => startRec(`word:${w}`, setWordAudio_(w))} style={{
                          minHeight: 44, padding: "0 12px", borderRadius: 10,
                          border: `2px solid ${needWordAudio ? C.red : C.gold}`,
                          background: "#fff", cursor: "pointer", fontSize: 15, fontWeight: 700,
                          color: needWordAudio ? C.red : "#8a6d12",
                        }}>🎤 录整个词</button>
                        <span style={{ fontSize: 12, color: needWordAudio ? C.red : "#B7AE9F" }}>
                          {a.stale ? "旧录音已失效，请重录"
                            : needWordAudio ? "还没录，孩子听不出这个词" : "还没录，会用单字接起来念"}
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 词句里用到、但不在本课字表里的字。孩子做「拼词语」「拼句子」时
            照样会听到这些字，可本课字表里没有它们，老师就没地方录。 */}
        {extraChars.length > 0 && (
          <div style={{
            background: "#FFFBF2", border: `2px solid ${C.gold}`, borderRadius: 14, padding: 12,
          }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 2 }}>
              🎤 词句里用到的其他字（{extraChars.length} 个）
            </div>
            <p style={{ fontSize: 13, color: "#8A8276", margin: "0 0 10px" }}>
              这些字不在本课字表里，但「拼词语」会念到。没录音的会用机器音，
              录一下就变成真人声。录音全站共用，在哪一课录都一样。
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {extraChars.map((ch) => {
                const a = extraAudio[ch] || {};
                return (
                  <div key={ch} style={{
                    display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap",
                    background: "#fff", border: `2px solid ${C.border}`, borderRadius: 10, padding: "6px 10px",
                  }}>
                    <span style={{ fontSize: 26, fontWeight: 800, width: 40, textAlign: "center" }}>{ch}</span>
                    {recKey === `extra:${ch}` ? (
                      <button onClick={stopRec} style={{
                        minHeight: 44, padding: "0 10px", borderRadius: 10, border: "none",
                        background: C.red, color: "#fff", fontWeight: 700, cursor: "pointer",
                      }}>⏹ 停</button>
                    ) : a.audio_url ? (
                      <>
                        <button onClick={() => playPreview(a.audio_url)} style={{
                          minHeight: 44, padding: "0 12px", borderRadius: 10, border: `2px solid ${C.bamboo}`,
                          background: "#fff", cursor: "pointer", fontSize: 16,
                        }}>▶️ 试听</button>
                        <button
                          onClick={() => setPendingRec({ key: `extra:${ch}`, ch, onGot: setExtraAudio_(ch) })}
                          style={{
                            minHeight: 44, padding: "0 10px", borderRadius: 10, border: `2px solid ${C.border}`,
                            background: "#fff", color: "#8A8276", cursor: "pointer", fontSize: 13, fontWeight: 700,
                          }}>🎤 重录</button>
                        <span style={{
                          fontSize: 12, color: "#8A8276", fontWeight: 600, padding: "2px 8px",
                          background: "#F5EFE7", borderRadius: 6, whiteSpace: "nowrap",
                        }}>
                          {a.reRecorded ? "刚录的（未保存）" : a.audio_by ? `📻 ${a.audio_by}` : "📻 已有录音"}
                        </span>
                      </>
                    ) : (
                      <>
                        <button onClick={() => startRec(`extra:${ch}`, setExtraAudio_(ch))} style={{
                          minHeight: 44, padding: "0 12px", borderRadius: 10, border: `2px solid ${C.gold}`,
                          background: "#fff", cursor: "pointer", fontSize: 15, fontWeight: 700, color: "#8a6d12",
                        }}>🎤 录音</button>
                        <span style={{ fontSize: 12, color: a.stale ? C.red : "#B7AE9F" }}>
                          {a.stale ? "旧录音已失效，现在是机器音，请重录" : "还没人录，现在是机器音"}
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <p style={{ fontSize: 12, color: "#9C9382", margin: 0 }}>
          干扰字（「找一找」用）现在从同级别的字里自动取，不用填。
        </p>

        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <BigButton color={C.bamboo} onClick={save} disabled={busy}>保存内容 💾</BigButton>
          {dirty && <span style={{ color: C.red, fontWeight: 700, fontSize: 14 }}>有未保存的修改</span>}
        </div>
      </div>
    </Card>
  );
}
