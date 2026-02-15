FROM node:20-slim

# התקנת FFmpeg וספריות גרפיות
RUN apt-get update && \
    apt-get install -y ffmpeg python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

# הגדרת תיקיית העבודה
WORKDIR /app

# העתקת הקבצים והתקנה
COPY package*.json ./
RUN npm install --production

# העתקת שאר הקוד (כולל התמונות)
COPY . .

# יצירת תיקייה לחיבור
RUN mkdir -p auth_info_baileys

# הרצה
CMD ["node", "index.js"]