import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { C } from "../theme";
import { shuffled } from "../utils";
import { BigButton } from "../components/ui";
import { playChar, stopAudio } from "../audio";
import { soundsAlike } from "../polyphones";

/* ===================================================================
   听一听 —— 放字音（老师录音优先，否则 TTS），孩子从四个字里点出来。
   对应马立平的「听音辨字」。
   =================================================================== */
export default function ListenActivity({ meta, onDone, onAnswer }) {
  const chars = meta.chars;
  const [idx, setIdx] = useState(0);
  const [shakeCh, setShakeCh] = useState(null);
  const [solved, setSolved] = useState(false);
  /* 这个字这一轮错过没有 —— 一个字只上报一次，以第一次点对不对为准 */
  const missedRef = useRef(new Set());
  const [audioOk, setAudioOk] = useState(true);
  const target = chars[idx];

  /* 选项里不能出现和目标同音的字 —— 只放一个字音让孩子选，混进同音字
     这题就无解了（L2 的 它/他/她 全念 tā，听到 tā 根本没法选）。
     字库里有 119 个字在自己级别内有完全同音的字，而干扰字正是从同级别
     里随机取的，所以撞上只是迟早的事。

     两道筛子：
       硬性 —— 拼音完全一样（含声调）的一律不要，这种题无解
       优先 —— 只差声调的（tā / tǎ）也尽量避开，靠听辨调对五六岁太难；
               但如果剔完不够三个，就退回只用硬性那道，宁可难一点也要凑齐选项 */
  const options = useMemo(() => {
    const norm = (p) => (p || "").trim().toLowerCase();
    const toneless = (p) => norm(p).normalize("NFD").replace(/[̀-ͯ]/g, "");
    const tp = norm(meta.pinyinOf?.[target] || meta.pinyins[idx]);

    const pool = (meta.distractors && meta.distractors.length ? meta.distractors : ["大", "小", "上", "下"])
      .filter((d) => d !== target);

    /* 硬性：读音撞上的一律不要。比的是全部读音，不是库里存的那一个 ——
       「教」存 jiào、「觉」存 jué，只比存的那个就会放「觉」进来，可
       孩子学过「睡觉」，听到 jiào 选「觉」完全说得通。 */
    const notHomophone = pool.filter((d) => !soundsAlike(target, tp, d, meta.pinyinOf?.[d]));

    /* 优先：只差声调的（tā / tǎ）也避开，靠听辨调是另一项技能。
       但剔完不够三个就退回上一道，宁可难一点也要凑齐选项。 */
    const alsoDiffTone = notHomophone.filter((d) => {
      const p = norm(meta.pinyinOf?.[d]);
      return !tp || !p || toneless(p) !== toneless(tp);
    });

    const picked = shuffled(alsoDiffTone.length >= 3 ? alsoDiffTone : notHomophone).slice(0, 3);
    return shuffled([target, ...picked]);
  }, [target, idx, meta.distractors, meta.pinyinOf, meta.pinyins]);

  const play = useCallback(() => {
    setAudioOk(playChar(target, meta.audioMap));
  }, [target, meta.audioMap]);

  /* 换到下一个字时自动播一次 */
  useEffect(() => {
    const t = setTimeout(play, 250);
    return () => clearTimeout(t);
  }, [play]);

  useEffect(() => stopAudio, []);

  const onPick = useCallback((ch) => {
    if (solved) return;
    if (ch === target) {
      if (onAnswer) onAnswer(target, !missedRef.current.has(target));
      setSolved(true);
      setTimeout(() => {
        if (idx + 1 >= chars.length) onDone();
        else { setIdx((i) => i + 1); setSolved(false); }
      }, 650);
    } else {
      missedRef.current.add(target);
      setShakeCh(ch);
      setTimeout(() => setShakeCh(null), 450);
    }
  }, [solved, target, idx, chars.length, onDone, onAnswer]);

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 18 }}>
      <p style={{ fontSize: 16, color: "#6B6356" }}>听一听读的是哪个字，点出来！</p>

      <button
        onClick={play}
        aria-label="播放字音"
        style={{
          width: 130, height: 130, minWidth: 56, borderRadius: "50%", border: "none", cursor: "pointer",
          background: "radial-gradient(circle at 35% 30%, #FFE9A8, " + C.gold + ")",
          boxShadow: "0 6px 0 rgba(0,0,0,0.12)", fontSize: 60, color: C.ink,
          display: "flex", alignItems: "center", justifyContent: "center",
          animation: solved ? "none" : "pa-pulse 1.6s ease-in-out infinite",
        }}
      >
        🔊
      </button>
      <BigButton color={C.bamboo} light onClick={play}>再听一次 🔁</BigButton>

      {!audioOk && (
        <p style={{ color: C.red, fontSize: 13, margin: 0, textAlign: "center" }}>
          这个设备暂时放不出声音，小提示：这个字读「{meta.pinyins[idx] || ""}」
        </p>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, width: "min(92vw, 360px)" }}>
        {options.map((ch) => {
          const isCorrect = solved && ch === target;
          return (
            <button
              key={ch}
              onClick={() => onPick(ch)}
              style={{
                minHeight: 92, borderRadius: 18, fontSize: 56, fontWeight: 800, color: C.ink, cursor: "pointer",
                border: "3px solid " + (isCorrect ? C.bamboo : C.border),
                background: isCorrect ? "#EAF6EC" : C.card,
                animation: shakeCh === ch ? "pa-shake .4s" : "none",
              }}
            >
              {ch}
            </button>
          );
        })}
      </div>

      <div style={{ fontWeight: 800, color: "#8A8276" }}>第 {idx + 1} / {chars.length} 个</div>
    </div>
  );
}
