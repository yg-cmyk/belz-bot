const pino = require('pino');
const fs = require('fs');
const path = require('path');
const os = require('os');
const ffmpeg = require('fluent-ffmpeg');
const sharp = require('sharp');
const qrcode = require('qrcode-terminal');
const nodemailer = require('nodemailer');

// ==========================================
// 🛡️ מנגנון למניעת קריסות (Anti-Crash)
// ==========================================
process.on('uncaughtException', (err) => {
    console.error('⚠️ שגיאה קריטית נתפסה (הבוט ממשיך לרוץ):', err);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('⚠️ הבטחה שלא טופלה (Unhandled Rejection):', reason);
});

// ==========================================
// 🛠️ ייבוא בטוח (Safe Import)
// ==========================================
const BaileysLib = require('@whiskeysockets/baileys');

function getBaileysFunction(name) {
    if (BaileysLib[name]) return BaileysLib[name];
    if (BaileysLib.default && BaileysLib.default[name]) return BaileysLib.default[name];
    return undefined;
}

const makeWASocketFunc = BaileysLib.default?.default || BaileysLib.default || BaileysLib;
const useMultiFileAuthStateFunc = getBaileysFunction('useMultiFileAuthState');
const makeInMemoryStoreFunc = getBaileysFunction('makeInMemoryStore');
const downloadMediaMessageFunc = getBaileysFunction('downloadMediaMessage');
const DisconnectReason = getBaileysFunction('DisconnectReason');
const jidNormalizedUser = getBaileysFunction('jidNormalizedUser');

// ==========================================
// 📧 הגדרות אימייל
// ==========================================
// הערה: בשרת מומלץ להשתמש ב-process.env.EMAIL_USER וכו', אבל זה יעבוד גם כך
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: '8562139@gmail.com',
        pass: 'zocu zvhu omac ayyr'
    }
});
const NOTIFICATION_EMAIL = '8562139@gmail.com'; 

// ==========================================
// ⚙️ הגדרות נתיבים (מותאם לשרת)
// ==========================================

// בשרת לינוקס (Railway) אין צורך להגדיר נתיב ידני ל-ffmpeg אם הוא מותקן ב-Docker
// הקוד ישתמש בהתקנה הגלובלית של המערכת.

// הגדרת נתיבי קבצי הוואטרמארק - הם חייבים להיות בתיקייה הראשית של הפרויקט!
const IMAGE_WATERMARK_PATH = path.join(__dirname, 'STK-20250131-WA0011.webp');
const VIDEO_WATERMARK_PATH = path.join(__dirname, 'logo.gif');

// בדיקה שהקבצים קיימים כדי למנוע שגיאות
if (!fs.existsSync(IMAGE_WATERMARK_PATH)) console.warn("⚠️ אזהרה: קובץ לוגו לתמונות חסר:", IMAGE_WATERMARK_PATH);
if (!fs.existsSync(VIDEO_WATERMARK_PATH)) console.warn("⚠️ אזהרה: קובץ לוגו לוידאו חסר:", VIDEO_WATERMARK_PATH);

const SOURCE_GROUP_ID = "120363406111481604@g.us"; 
const TARGET_GROUPS = [
    "972523413357-1588261705@g.us", // קבוצה מספר 1
    "14384061532-1594319979@g.us"  // קבוצה מספר 2
];

const GROUP_NAMES = {
    "972523413357-1588261705@g.us": "פורום בעלזא פנימי 2",
    "14384061532-1594319979@g.us": "פורום בעלזא פנימי 1"
};

const FOOTER_TEXT = "\n\n*מערכת פורום בעלזא פנימי*";
const FILE_NAME_SUFFIX = " - מערכת פורום בעלזא פנימי";

const TEMP_DIR = os.tmpdir();
const CACHE_DIR = path.join(__dirname, 'media_cache');
if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR);

const AUTH_FOLDER = 'auth_info_baileys'; 
if (!fs.existsSync(AUTH_FOLDER)) fs.mkdirSync(AUTH_FOLDER);

const MAP_FILE = 'message_map.json';

// ==========================================
// 📊 הגדרות אקסל (CSV)
// ==========================================
const CSV_FILE = 'view_log.csv';
const processedViews = new Set(); 

function logToCSV(data) {
    const BOM = '\uFEFF'; 
    if (!fs.existsSync(CSV_FILE)) {
        const headers = 'תאריך,שעה,שם הקבוצה,שם איש הקשר,מספר טלפון,תוכן ההודעה,Message ID\n';
        fs.writeFileSync(CSV_FILE, BOM + headers, { encoding: 'utf8' });
    }

    const cleanContent = (data.content || '').replace(/,/g, ' ').replace(/\n/g, ' ').replace(/"/g, '""');
    const cleanGroup = (data.group || '').replace(/,/g, ' ');
    const cleanName = (data.name || 'לא ידוע').replace(/,/g, ' ');
    const cleanViewer = (data.viewer || '').replace(/'/g, ''); 

    const row = `${data.date},${data.time},${cleanGroup},${cleanName},'${cleanViewer},"${cleanContent}",${data.messageId}\n`;

    try {
        fs.appendFileSync(CSV_FILE, row, { encoding: 'utf8' });
        console.log(`📝 צפייה נרשמה באקסל: ${cleanName} | טלפון: ${cleanViewer}`);
    } catch (err) {
        console.error(`⚠️ שגיאה ברישום ל-CSV:`, err);
    }
}

// ==========================================
// 💾 זיכרון ומפות
// ==========================================
let store;
if (typeof makeInMemoryStoreFunc === 'function') {
    store = makeInMemoryStoreFunc({ logger: pino().child({ level: 'silent', stream: 'store' }) });
    try { if(fs.existsSync('./baileys_store_multi.json')) store.readFromFile('./baileys_store_multi.json'); } catch(e){}
    setInterval(() => { try { store.writeToFile('./baileys_store_multi.json'); } catch(e){} }, 10_000);
}

let messageMap = new Map();
const revokedMessagesSet = new Set();

if (fs.existsSync(MAP_FILE)) {
    try {
        const rawData = fs.readFileSync(MAP_FILE);
        const parsedData = JSON.parse(rawData);
        messageMap = new Map(parsedData);
        console.log(`📂 מפת הודעות נטענה: ${messageMap.size} רשומות.`);
    } catch (e) {
        console.error("⚠️ שגיאה בטעינת מפת הודעות:", e);
    }
}

function saveMessageMap() {
    try {
        const data = JSON.stringify(Array.from(messageMap.entries()));
        fs.writeFileSync(MAP_FILE, data);
    } catch (e) { console.error("שגיאה בשמירת מפה:", e); }
}

function cleanMessageMap() {
    if (messageMap.size > 5000) {
        const keysToDelete = Array.from(messageMap.keys()).slice(0, 1000);
        keysToDelete.forEach(key => messageMap.delete(key));
        saveMessageMap();
    }
    try {
        const files = fs.readdirSync(CACHE_DIR);
        const now = Date.now();
        files.forEach(file => {
            const filePath = path.join(CACHE_DIR, file);
            const stats = fs.statSync(filePath);
            if (now - stats.mtimeMs > 3600 * 1000) { 
                fs.unlinkSync(filePath);
            }
        });
    } catch(e) {}
}

// ==========================================
// 📊 מנגנון דיווח מחיקות
// ==========================================
let deletionBuffer = [];
let deletionTimer = null;

function addToDeletionBuffer(sourceMsg, deletedTargetsCount, targetDetails) {
    deletionBuffer.push({ source: sourceMsg, count: deletedTargetsCount, details: targetDetails });
    if (deletionTimer) clearTimeout(deletionTimer);
    deletionTimer = setTimeout(sendBufferedEmail, 20_000);
}

async function sendBufferedEmail() {
    if (deletionBuffer.length === 0) return;
    const totalSourceMessages = deletionBuffer.length;
    let totalDeletedInTargets = 0;
    const groupsStats = {};
    TARGET_GROUPS.forEach(id => groupsStats[id] = 0);

    deletionBuffer.forEach(item => {
        totalDeletedInTargets += item.count;
        item.details.forEach(groupId => {
            if (groupsStats[groupId] !== undefined) groupsStats[groupId]++;
        });
    });

    let groupsListHTML = '';
    for (const [groupId, count] of Object.entries(groupsStats)) {
        if (count > 0) {
            const name = GROUP_NAMES[groupId] || "קבוצה לא ידועה";
            groupsListHTML += `<li><strong>${name}</strong>: ${count} הודעות</li>`;
        }
    }

    let contentListHTML = deletionBuffer.map(item => 
        `<div style="background:#f9f9f9; padding:5px; margin-bottom:5px; border-radius:4px; font-size:12px;">
            👤 ${item.source.participant || 'לא ידוע'}<br>
            📄 ${item.source.text || 'מדיה/קובץ'}
         </div>`
    ).join('');

    const htmlContent = `
    <div dir="rtl" style="font-family: Arial, sans-serif; color: #333;">
        <h2 style="color: #d32f2f;">דוח מחיקת הודעות</h2>
        <p>נמחקו <strong>${totalSourceMessages}</strong> הודעות במקור.</p>
        <ul>${groupsListHTML}</ul>
        <hr>
        <details>
            <summary>לחץ לפירוט התוכן</summary>
            ${contentListHTML}
        </details>
    </div>`;

    try {
        await transporter.sendMail({
            from: 'Forum Belz Bot',
            to: NOTIFICATION_EMAIL,
            subject: `דוח מחיקה: ${totalDeletedInTargets} פעולות`,
            html: htmlContent
        });
        console.log(`📧 דוח מחיקה נשלח.`);
    } catch (e) { console.error('❌ שגיאה בשליחת מייל:', e); }

    deletionBuffer = [];
    deletionTimer = null;
}

// ==========================================
// 🛠️ וידאו ועזרים
// ==========================================
async function compressAndWatermarkVideo(inputPath, outputPath) {
    return new Promise((resolve, reject) => {
        ffmpeg.ffprobe(inputPath, (err, metadata) => {
            if (err) return reject(err);
            const width = metadata.streams.find(s => s.codec_type === 'video')?.width || 1280;
            const targetWidth = Math.min(width, 1280); 
            let logoWidth = Math.floor(targetWidth * 0.25);
            if (logoWidth % 2 !== 0) logoWidth -= 1;

            ffmpeg(inputPath)
                .input(VIDEO_WATERMARK_PATH)
                .inputOption('-ignore_loop 0') 
                .complexFilter([
                    `[0:v]scale=${targetWidth}:-2[vid];` +
                    `[1:v]scale=${logoWidth}:-2[wm];` +
                    `[vid][wm]overlay=10:main_h-overlay_h-10:shortest=1` 
                ])
                .outputOptions([
                    '-c:v libx264', '-preset fast', '-crf 26', 
                    '-pix_fmt yuv420p', '-movflags +faststart',
                    '-c:a aac', '-b:a 128k'
                ])
                .save(outputPath)
                .on('end', () => resolve(true))
                .on('error', reject);
        });
    });
}

function getNewTextFromEdit(editedMsg) {
    if (!editedMsg) return null;
    return editedMsg.caption || 
           editedMsg.text || 
           editedMsg.conversation || 
           editedMsg.extendedTextMessage?.text || 
           editedMsg.imageMessage?.caption || 
           editedMsg.videoMessage?.caption || 
           editedMsg.protocolMessage?.editedMessage?.conversation ||
           null;
}

async function editMessageSmart({ sock, targetGroup, targetMsgId, newText }) {
    const botJid = jidNormalizedUser(sock.user.id);
    try {
        await sock.sendMessage(targetGroup, {
            edit: {
                remoteJid: targetGroup,
                fromMe: true,
                id: targetMsgId,
                participant: botJid
            },
            text: newText
        });
    } catch (error) {
        console.error(`❌ כישלון בעריכה לקבוצה ${targetGroup}:`, error.message);
    }
}

// ==========================================
// 📊 פונקציה מרכזית לרישום צפייה
// ==========================================
function processReadEvent(groupId, participant, messageId) {
    if (!TARGET_GROUPS.includes(groupId)) return;
    if (!participant) return;

    const uniqueKey = `${messageId}_${participant}`;
    if (processedViews.has(uniqueKey)) return;
    processedViews.add(uniqueKey);

    console.log(`🔎 זוהתה צפייה חדשה! ${participant} בקבוצה ${groupId}`);

    let contactName = 'לא ידוע';
    const phoneNumber = participant.split('@')[0];
    
    if (store && store.contacts[participant]) {
        contactName = store.contacts[participant].name || 
                      store.contacts[participant].notify || 
                      store.contacts[participant].verifiedName || 
                      'לא ידוע';
    }

    let msgContent = '[תוכן לא זמין]';
    const msgRecord = store?.loadMessage(groupId, messageId);
    if (msgRecord) {
        msgContent = msgRecord.message?.conversation || 
                     msgRecord.message?.extendedTextMessage?.text || 
                     msgRecord.message?.imageMessage?.caption || 
                     msgRecord.message?.videoMessage?.caption || 
                     '[מדיה/קובץ]';
    }

    const now = new Date();
    logToCSV({
        date: now.toLocaleDateString('he-IL'),
        time: now.toLocaleTimeString('he-IL'),
        group: GROUP_NAMES[groupId] || groupId,
        name: contactName,
        viewer: phoneNumber,
        content: msgContent,
        messageId: messageId
    });
}

// ==========================================
// 🔄 תור הודעות משופר (עם סידור אוטומטי)
// ==========================================
const messageQueue = [];
let isProcessingQueue = false;
let incomingBuffer = []; // חדר המתנה להודעות
let bufferTimer = null;  // טיימר להמתנה

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// פונקציה לחילוץ זמן מדוייק לצורך מיון
function getMessageTime(msg) {
    if (!msg.messageTimestamp) return 0;
    return typeof msg.messageTimestamp === 'number' 
        ? msg.messageTimestamp 
        : (msg.messageTimestamp.low || 0);
}

// פונקציה לניהול חדר ההמתנה ומיון ההודעות
function addToQueueSafe(msg, sock) {
    incomingBuffer.push(msg);
    
    // איפוס הטיימר בכל פעם שנכנסת הודעה חדשה (כדי לתפוס את כל האלבום)
    if (bufferTimer) clearTimeout(bufferTimer);

    bufferTimer = setTimeout(() => {
        // 1. מיון חדר ההמתנה לפי הזמן
        incomingBuffer.sort((a, b) => getMessageTime(a) - getMessageTime(b));

        console.log(`📥 מעביר ${incomingBuffer.length} הודעות ממויינות לתור הביצוע...`);

        // 2. העברה לתור הראשי
        incomingBuffer.forEach(m => messageQueue.push(m));
        
        // 3. ניקוי חדר ההמתנה
        incomingBuffer = [];
        
        // 4. התחלת ביצוע
        processQueue(sock);
    }, 1000); // ממתין שנייה אחת כדי לוודא שכל התמונות הגיעו
}

// ==========================================
// 🤖 הבוט
// ==========================================
async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthStateFunc(AUTH_FOLDER);
    
    const sock = makeWASocketFunc({
        auth: state,
        printQRInTerminal: true, // בשרת נרצה לראות את ה-QR בלוגים
        logger: pino({ level: 'silent' }),
        browser: ["Belz Forum Bot", "Linux", "1.0.0"],
        connectTimeoutMs: 60000,
        retryRequestDelayMs: 5000,
        markOnlineOnConnect: true, 
        syncFullHistory: true,     
        
        getMessage: async (key) => {
            if (store && store.loadMessage) {
                const loaded = await store.loadMessage(key.remoteJid, key.id);
                return loaded?.message || undefined;
            }
            return undefined;
        }
    });

    if (store && store.bind) store.bind(sock.ev);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;
        if (qr) qrcode.generate(qr, { small: true });
        if (connection === 'close') {
            const error = lastDisconnect?.error;
            const statusCode = error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            console.log(`🔌 חיבור נותק. קוד שגיאה: ${statusCode}, מתחבר מחדש: ${shouldReconnect}`);
            if (shouldReconnect) setTimeout(startBot, 3000); 
        } else if (connection === 'open') {
            console.log('✅ הבוט מחובר!');
        }
    });

    sock.ev.on('creds.update', saveCreds);

    // ============================================================
    // 👁️ מעקב צפיות - ערוץ 1
    // ============================================================
    sock.ev.on('message-receipt.update', async (events) => {
        for (const event of events) {
            const isRead = event.type === 'read' || event.receipt?.type === 'read';
            if (isRead) {
                const groupId = event.key.remoteJid;
                let participant = event.key.participant || event.receipt?.userJid || event.participant;
                processReadEvent(groupId, participant, event.key.id);
            }
        }
    });

    // ============================================================
    // 👁️ מעקב צפיות - ערוץ 2 (סטטוס)
    // ============================================================
    sock.ev.on('messages.update', async (updates) => {
        for (const { key, update } of updates) {
            if (update.status === 3 || update.status === 4 || update.status === 'READ') {
                const groupId = key.remoteJid;
                const participant = key.participant;
                if (participant) {
                     processReadEvent(groupId, participant, key.id);
                }
            }
        }
    });

    // ============================================================
    // 📨 טיפול בהודעות
    // ============================================================
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;

        for (const msg of messages) {
            try {
                const remoteJid = msg.key.remoteJid;
                const protocolMsg = msg.message?.protocolMessage;

                // 1️⃣ מחיקה
                if (protocolMsg && protocolMsg.type === 0) {
                    const keyToRevoke = protocolMsg.key;
                    if (keyToRevoke.remoteJid === SOURCE_GROUP_ID) {
                        console.log(`🗑️ זוהתה מחיקה במקור: ${keyToRevoke.id}`);
                        revokedMessagesSet.add(keyToRevoke.id);
                        
                        let oldContent = "תוכן לא זמין";
                        const loadedMsg = store?.loadMessage(keyToRevoke.remoteJid, keyToRevoke.id);
                        if (loadedMsg) oldContent = loadedMsg.message?.conversation || "מדיה/קובץ";

                        let deletedCount = 0;
                        let deletedGroups = [];

                        if (messageMap.has(keyToRevoke.id)) {
                            const mapData = messageMap.get(keyToRevoke.id);
                            const targets = mapData.targets || mapData;

                            for (const targetGroup of TARGET_GROUPS) {
                                if (targets[targetGroup]) {
                                    try {
                                        await sock.sendMessage(targetGroup, { delete: { remoteJid: targetGroup, fromMe: true, id: targets[targetGroup], participant: sock.user.id } });
                                        deletedCount++;
                                        deletedGroups.push(targetGroup);
                                    } catch (e) {
                                        console.error(`⚠️ שגיאה במחיקת הודעה בקבוצה ${targetGroup}:`, e.message);
                                    }
                                }
                            }
                        }
                        addToDeletionBuffer({ participant: msg.key.participant, text: oldContent }, deletedCount, deletedGroups);
                    }
                    continue;
                }

                // 2️⃣ עריכה
                if (protocolMsg && protocolMsg.type === 14) {
                    const keyToEdit = protocolMsg.key;
                    const editedContent = protocolMsg.editedMessage;

                    if (keyToEdit.remoteJid === SOURCE_GROUP_ID) {
                        console.log(`✏️ זוהתה עריכה להודעה: ${keyToEdit.id}`);
                        
                        if (!messageMap.has(keyToEdit.id)) continue;
                        
                        const newTextRaw = getNewTextFromEdit(editedContent);
                        if (!newTextRaw) continue;

                        const finalNewText = newTextRaw + FOOTER_TEXT;
                        const mapData = messageMap.get(keyToEdit.id);
                        const targets = mapData.targets || mapData;
                        const savedType = mapData.type || 'text';

                        if (savedType === 'text') {
                            for (const targetGroup of TARGET_GROUPS) {
                                const targetMsgId = targets[targetGroup];
                                if (targetMsgId) {
                                    await editMessageSmart({ sock, targetGroup, targetMsgId, newText: finalNewText });
                                }
                            }
                        } 
                        else if (savedType === 'image' || savedType === 'video') {
                            let cachedFileName = savedType === 'image' ? (keyToEdit.id + '.jpg') : (keyToEdit.id + '.mp4');
                            const cachedFilePath = path.join(CACHE_DIR, cachedFileName);

                            if (!fs.existsSync(cachedFilePath)) continue;
                            const mediaBuffer = fs.readFileSync(cachedFilePath);
                            
                            let contentToSend = savedType === 'image' 
                                ? { image: mediaBuffer, caption: finalNewText }
                                : { video: mediaBuffer, caption: finalNewText };

                            const newTargetsMap = {};
                            for (const targetGroup of TARGET_GROUPS) {
                                const oldMsgId = targets[targetGroup];
                                if (oldMsgId) {
                                    try { await sock.sendMessage(targetGroup, { delete: { remoteJid: targetGroup, fromMe: true, id: oldMsgId, participant: sock.user.id } }); } catch(e){}
                                    try {
                                        const sent = await sock.sendMessage(targetGroup, contentToSend);
                                        if (sent) newTargetsMap[targetGroup] = sent.key.id;
                                    } catch(e){}
                                }
                            }
                            messageMap.set(keyToEdit.id, { targets: newTargetsMap, type: savedType });
                            saveMessageMap();
                        }
                    }
                    continue;
                }

                // 3️⃣ הודעה חדשה - משתמשים בפונקציה הבטוחה
                if (!msg.message) continue;
                if (remoteJid === SOURCE_GROUP_ID && !msg.key.fromMe) {
                    console.log(`⏳ הודעה נכנסה למיון: ${msg.key.id}`);
                    addToQueueSafe(msg, sock);
                }
            } catch (err) {
                console.error("❌ שגיאה כללית בלולאת ההודעות:", err);
            }
        }
    });
}

// ==========================================
// ⚙️ עיבוד תור הודעות (עם סימון חכם: ✅, ❌, 1️⃣, 2️⃣)
// ==========================================
async function processQueue(sock) {
    if (isProcessingQueue) return;
    isProcessingQueue = true;

    while (messageQueue.length > 0) {
        console.log(`📚 הודעות ממתינות בתור: ${messageQueue.length}`);
        
        const msg = messageQueue.shift();
        const msgId = msg.key.id;
        
        // --- שלב 1: סימון התחלתי - שעון חול ⌛ ---
        try {
            await sock.sendMessage(SOURCE_GROUP_ID, { 
                react: {
                    text: '⌛',
                    key: msg.key
                }
            });
        } catch (e) {
            console.error('⚠️ לא הצלחתי לשלוח ריאקשן ⌛:', e.message);
        }
        // -----------------------------------------------------------

        try {
            if (revokedMessagesSet.has(msgId)) {
                await sock.sendMessage(SOURCE_GROUP_ID, { react: { text: '❌', key: msg.key } });
                continue;
            }

            const contextInfo = msg.message.extendedTextMessage?.contextInfo || 
                                msg.message.imageMessage?.contextInfo || 
                                msg.message.videoMessage?.contextInfo || 
                                msg.message.documentMessage?.contextInfo ||
                                msg.message.audioMessage?.contextInfo;

            const quotedSourceId = contextInfo?.stanzaId; 
            const messageContent = msg.message;
            const textRaw = messageContent.conversation || 
                            messageContent.extendedTextMessage?.text || 
                            messageContent.imageMessage?.caption || 
                            messageContent.videoMessage?.caption || "";
            
            const finalCaption = textRaw ? (textRaw + FOOTER_TEXT) : "";

            const isImage = !!messageContent.imageMessage;
            const isVideo = !!messageContent.videoMessage;
            const isAudio = !!messageContent.audioMessage;
            const isDocument = !!messageContent.documentMessage;

            let tempPath = null;
            let finalPath = null;
            const currentMsgMap = {}; 
            
            let currentMsgType = 'text';
            if (isImage) currentMsgType = 'image';
            else if (isVideo) currentMsgType = 'video';
            else if (isDocument) currentMsgType = 'document';
            else if (isAudio) currentMsgType = 'audio';

            console.log(`⚙️ מעבד הודעה (${msgId}) סוג: ${currentMsgType}...`);
            let contentToSend = null;
            let msgType = 'text';

            if (!isImage && !isVideo && !isAudio && !isDocument && textRaw) {
                contentToSend = { text: finalCaption };
            } 
            else if (isImage || isVideo || isAudio || isDocument) {
                const buffer = await downloadMediaMessageFunc(msg, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
                
                if (isImage) {
                    msgType = 'image';
                    const meta = await sharp(buffer).metadata();
                    const watermarkWidth = Math.floor(meta.width * 0.145); 
                    
                    // שימוש בנתיב היחסי המוגדר למעלה
                    const watermark = await sharp(IMAGE_WATERMARK_PATH).resize({ width: watermarkWidth }).toBuffer();
                    const processedBuffer = await sharp(buffer).composite([{ input: watermark, gravity: 'southwest' }]).toBuffer();
                    contentToSend = { image: processedBuffer, caption: finalCaption };
                    fs.writeFileSync(path.join(CACHE_DIR, msgId + '.jpg'), processedBuffer);
                } 
                else if (isVideo) {
                    msgType = 'video';
                    tempPath = path.join(TEMP_DIR, `raw_${msgId}.mp4`);
                    finalPath = path.join(TEMP_DIR, `final_${msgId}.mp4`);
                    fs.writeFileSync(tempPath, buffer);
                    await compressAndWatermarkVideo(tempPath, finalPath);
                    contentToSend = { video: { url: finalPath }, caption: finalCaption };
                    fs.copyFileSync(finalPath, path.join(CACHE_DIR, msgId + '.mp4'));
                } 
                else if (isAudio) {
                    msgType = 'audio';
                    contentToSend = { audio: buffer, mimetype: messageContent.audioMessage.mimetype, ptt: messageContent.audioMessage.ptt };
                } 
                else if (isDocument) {
                    msgType = 'document';
                    const doc = messageContent.documentMessage;
                    let fileName = doc.fileName || "file";
                    const ext = path.extname(fileName);
                    const base = path.basename(fileName, ext);
                    contentToSend = { document: buffer, mimetype: doc.mimetype, fileName: `${base}${FILE_NAME_SUFFIX}${ext}`, caption: finalCaption };
                }
            } else {
                console.log(`⚠️ סוג הודעה לא נתמך (${msgId}). מדלג.`);
            }

            // מערך לשמירת אינדקסים של קבוצות שנכשלו
            const failedIndices = [];

            if (contentToSend) {
                const botJid = jidNormalizedUser(sock.user.id);

                for (let i = 0; i < TARGET_GROUPS.length; i++) {
                    const target = TARGET_GROUPS[i];
                    const groupName = GROUP_NAMES[target] || target;
                    try {
                        let finalContent = { ...contentToSend };
                        
                        if (quotedSourceId && messageMap.has(quotedSourceId)) {
                            const mapData = messageMap.get(quotedSourceId);
                            const targetMapping = mapData.targets || mapData;
                            const targetMsgId = targetMapping ? targetMapping[target] : null;
                            if (targetMsgId) {
                                finalContent.contextInfo = {
                                    ...(finalContent.contextInfo || {}), 
                                    stanzaId: targetMsgId, 
                                    participant: botJid,   
                                    quotedMessage: { conversation: "..." }
                                };
                            }
                        }

                        const sentMsg = await sock.sendMessage(target, finalContent);
                        
                        if (sentMsg) {
                            currentMsgMap[target] = sentMsg.key.id;
                            console.log(`   ✅ נשלח בהצלחה ל: ${groupName}`);
                        } else {
                            // אם לא נזרקה שגיאה אבל גם לא הוחזר אובייקט (נדיר)
                            failedIndices.push(i);
                        }
                        
                        if (msgType === 'video') await sleep(3000);
                        else await sleep(800);

                    } catch (sendError) {
                        console.error(`   ❌ נכשל בשליחה ל: ${groupName}`, sendError.message);
                        failedIndices.push(i); // שומרים את אינדקס הקבוצה שנכשלה
                    }
                }
                
                if (Object.keys(currentMsgMap).length > 0) {
                    messageMap.set(msgId, { targets: currentMsgMap, type: currentMsgType });
                    saveMessageMap();
                    console.log(`🗺️ הודעה מופתה: ${msgId} -> ${currentMsgType}`);
                    cleanMessageMap();
                }
            } else {
                // אם לא היה תוכן לשליחה (למשל סוג לא נתמך), נחשב ככישלון מלא
                failedIndices.push(0, 1);
            }

            // --- שלב 2: קביעת האייקון הסופי ---
            let finalIcon = '✅'; // ברירת מחדל: הצלחה

            // אם מספר הכישלונות שווה למספר הקבוצות -> כישלון מוחלט
            if (failedIndices.length === TARGET_GROUPS.length) {
                finalIcon = '❌'; 
            } 
            else if (failedIndices.length > 0) {
                // אם היו כישלונות חלקיים
                if (failedIndices.includes(0)) {
                    finalIcon = '1️⃣'; // נכשל בקבוצה הראשונה
                } else if (failedIndices.includes(1)) {
                    finalIcon = '2️⃣'; // נכשל בקבוצה השנייה
                }
            }

            try {
                await sock.sendMessage(SOURCE_GROUP_ID, { 
                    react: {
                        text: finalIcon, 
                        key: msg.key 
                    }
                });
            } catch (e) {
                console.error('⚠️ שגיאה בעדכון ריאקשן סופי:', e.message);
            }
            // ---------------------------------------------------

            if (tempPath && fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
            if (finalPath && fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
            if (global.gc) global.gc();

        } catch (e) {
            console.error('❌ שגיאה בעיבוד הודעה:', e.message);
            try { 
                await sock.sendMessage(SOURCE_GROUP_ID, { 
                    react: { text: '❌', key: msg.key }
                });
            } catch(err){}
        }
        await sleep(1000);
    }
    isProcessingQueue = false;
}

startBot();