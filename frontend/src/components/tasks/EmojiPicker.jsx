import React, { useState } from 'react';
import { Smile } from 'lucide-react';
import { useDismiss } from '../../hooks/useDismiss';

const GROUPS = {
  Smileys: '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 😘 😋 😎 🤩 🤔 🤨 😐 😏 🙄 😬 😴 😷 🤒 🤯 😕 😟 😮 😢 😭 😱 😡 🥳 🥺',
  People: '👍 👎 👌 ✌️ 🤞 👏 🙌 🙏 💪 👋 🤝 ☝️ 👇 👉 👈 ✍️ 👀 🧑‍💻',
  Work: '✅ ❌ ⚠️ ❗ ❓ ⏰ ⏳ 📅 📌 📎 📞 📧 📦 📝 📄 📷 💰 💷 🧾 🔑 🔧 🚗 🚲 🏠 🏢 ✈️ 🔥 ⭐ 🎉 ❤️'
};

const EmojiPicker = ({ onPick }) => {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useDismiss(isOpen, () => setIsOpen(false));
  return (
    <span className="update-menu" ref={ref}>
      <button type="button" className="comment-upload-button" title="Add an emoji" aria-label="Add an emoji" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}><Smile size={17} /></button>
      {isOpen && (
        <div className="update-menu-panel emoji-panel">
          {Object.entries(GROUPS).map(([name, emojis]) => (
            <div key={name}>
              <strong>{name}</strong>
              <div>{emojis.split(' ').map((emoji) => <button type="button" key={emoji} aria-label={emoji} onClick={() => { setIsOpen(false); onPick(emoji); }}>{emoji}</button>)}</div>
            </div>
          ))}
        </div>
      )}
    </span>
  );
};

export default EmojiPicker;
