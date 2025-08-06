const cron = require('node-cron');
const moment = require('moment');
const { EmbedBuilder } = require('discord.js');
const { getAllProgressData, findWorkById } = require('./utils/database');
const { calculatePeriodStatistics } = require('./utils/statistics');
const { google } = require('googleapis');

// Google Sheets設定
function getSheets() {
    const auth = new google.auth.GoogleAuth({
        credentials: {
            client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
            private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        },
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });

    return google.sheets({ version: 'v4', auth });
}

// 定期実行タスクの設定
function setupCronJobs(client) {
    console.log('🔄 定期実行タスクを設定中...');

    // 1. 毎日9時: 朝の執筆準備通知
    cron.schedule('0 9 * * *', () => {
        sendMorningMotivation(client);
    }, {
        timezone: process.env.TIMEZONE || 'Asia/Tokyo'
    });

    // 2. 毎日19時: 夜の進捗確認通知（既存）
    cron.schedule('0 19 * * *', () => {
        sendDailyReminder(client);
    }, {
        timezone: process.env.TIMEZONE || 'Asia/Tokyo'
    });

    // 3. 毎日20時: 締切アラート確認
    cron.schedule('0 20 * * *', () => {
        sendDeadlineAlerts(client);
    }, {
        timezone: process.env.TIMEZONE || 'Asia/Tokyo'
    });

    // 4. 毎週月曜日9時: 週間目標設定
    cron.schedule('0 9 * * 1', () => {
        sendWeeklyGoalSetting(client);
    }, {
        timezone: process.env.TIMEZONE || 'Asia/Tokyo'
    });

    // 5. 毎週金曜日18時: 週間振り返り
    cron.schedule('0 18 * * 5', () => {
        sendWeeklyReflection(client);
    }, {
        timezone: process.env.TIMEZONE || 'Asia/Tokyo'
    });

    // 6. 毎月1日9時: 月間目標設定
    cron.schedule('0 9 1 * *', () => {
        sendMonthlyGoalSetting(client);
    }, {
        timezone: process.env.TIMEZONE || 'Asia/Tokyo'
    });

    // 7. 毎日21時: 特別通知確認（連続記録・目標達成）
    cron.schedule('0 21 * * *', () => {
        sendSpecialNotifications(client);
    }, {
        timezone: process.env.TIMEZONE || 'Asia/Tokyo'
    });

    console.log('✅ 全ての定期実行タスクを設定しました');
}

// 1. 朝の執筆準備通知
async function sendMorningMotivation(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const activeWorks = await getActiveWorks();
        const tips = getMorningTips();
        
        const embed = new EmbedBuilder()
            .setColor(0xff9500)
            .setTitle('🌅 おはようございます！今日も執筆頑張りましょう！')
            .setTimestamp();

        if (activeWorks.length > 0) {
            let workList = '';
            activeWorks.forEach(work => {
                const urgencyEmoji = work.daysLeft <= 3 ? '🚨' : work.daysLeft <= 7 ? '⚠️' : '✍️';
                workList += `${urgencyEmoji} **${work.title}** (締切まで${work.daysLeft}日) - 進捗率: ${work.progress}%\n`;
            });

            embed.addFields(
                { name: '📋 今日の予定作品', value: workList, inline: false },
                { name: '🎯 今日の目標', value: '継続は力なり！少しずつでも前進しましょう', inline: false }
            );
        } else {
            embed.setDescription('現在進行中の作品はありません。\n新しい作品の登録から始めませんか？');
        }

        embed.addFields({ name: '💡 今日のコツ', value: tips, inline: false });

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('朝の通知エラー:', error);
    }
}

// 2. 締切アラート
async function sendDeadlineAlerts(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const urgentWorks = await getUrgentWorks();
        
        if (urgentWorks.length === 0) return;

        urgentWorks.forEach(async (work) => {
            let alertColor = 0xff0000; // 赤
            let alertTitle = '';
            let alertDescription = '';

            if (work.daysLeft === 0) {
                alertTitle = '🚨 今日が締切です！';
                alertDescription = `**${work.title}** の締切は今日です！\n現在の進捗: ${work.progress}%`;
                alertColor = 0xff0000;
            } else if (work.daysLeft === 1) {
                alertTitle = '⚠️ 明日が締切です！';
                alertDescription = `**${work.title}** の締切は明日です！\n現在の進捗: ${work.progress}%`;
                alertColor = 0xff6600;
            } else if (work.daysLeft <= 3) {
                alertTitle = `📅 締切まであと${work.daysLeft}日です`;
                alertDescription = `**${work.title}** の締切が近づいています\n現在の進捗: ${work.progress}%`;
                alertColor = 0xffaa00;
            }

            const embed = new EmbedBuilder()
                .setColor(alertColor)
                .setTitle(alertTitle)
                .setDescription(alertDescription)
                .addFields(
                    { name: '残り字数', value: `${work.remainingChars}字`, inline: true },
                    { name: '必要ペース', value: `${work.requiredDailyChars}字/日`, inline: true }
                )
                .setTimestamp();

            if (work.progress >= 90) {
                embed.addFields({ name: '🎉 応援メッセージ', value: 'もうすぐ完成ですね！最後まで頑張って！', inline: false });
            } else if (work.progress >= 50) {
                embed.addFields({ name: '💪 応援メッセージ', value: '半分を超えています！この調子で頑張りましょう！', inline: false });
            } else {
                embed.addFields({ name: '🔥 応援メッセージ', value: 'まだ時間はあります！集中して取り組みましょう！', inline: false });
            }

            await channel.send({ embeds: [embed] });
        });
    } catch (error) {
        console.error('締切アラートエラー:', error);
    }
}

// 3. 週間目標設定（月曜朝）
async function sendWeeklyGoalSetting(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const lastWeekStats = await calculatePeriodStatistics(
            moment().subtract(1, 'week').startOf('week'),
            moment().subtract(1, 'week').endOf('week')
        );

        const suggestedGoal = Math.max(lastWeekStats.totalChars * 1.1, 1000);

        const embed = new EmbedBuilder()
            .setColor(0x00aa55)
            .setTitle('🌟 新しい週の始まりです！')
            .addFields(
                { name: '📊 先週の実績', value: `✍️ 執筆日数: ${lastWeekStats.writingDays}日\n📝 総字数: ${lastWeekStats.totalChars.toLocaleString()}字\n📈 平均: ${lastWeekStats.averageChars}字/日`, inline: false },
                { name: '🎯 今週の目標提案', value: `• 毎日少しずつでも執筆する\n• 今週は${suggestedGoal.toLocaleString()}字を目指してみませんか？\n• 新しい執筆技法を1つ試してみる`, inline: false },
                { name: '💪 励ましメッセージ', value: '継続は力なり！小さな積み重ねが大きな成果につながります！', inline: false }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('週間目標設定エラー:', error);
    }
}

// 4. 週間振り返り（金曜夜）
async function sendWeeklyReflection(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const thisWeekStats = await calculatePeriodStatistics(
            moment().startOf('week'),
            moment().endOf('week')
        );

        let reflectionMessage = '';
        if (thisWeekStats.writingDays >= 6) {
            reflectionMessage = '🌟 素晴らしい！ほぼ毎日執筆されました！完璧な週でした！';
        } else if (thisWeekStats.writingDays >= 4) {
            reflectionMessage = '👍 良いペースで執筆されていますね！安定した執筆習慣です！';
        } else if (thisWeekStats.writingDays >= 2) {
            reflectionMessage = '📝 継続して執筆されています！来週はもう少し増やしてみませんか？';
        } else {
            reflectionMessage = '💪 来週は新しいスタート！小さな目標から始めましょう！';
        }

        const embed = new EmbedBuilder()
            .setColor(0x6a5acd)
            .setTitle('🎉 お疲れ様でした！今週もよく頑張りました！')
            .addFields(
                { name: '📊 今週の成果', value: `✍️ 執筆日数: ${thisWeekStats.writingDays}日\n📝 総字数: ${thisWeekStats.totalChars.toLocaleString()}字\n🏆 連続執筆: ${thisWeekStats.writingStreak}日継続中\n📚 完了作品: ${thisWeekStats.completedWorks}作品`, inline: false },
                { name: '🌟 振り返り', value: reflectionMessage, inline: false },
                { name: '💝 週末のメッセージ', value: '週末はゆっくり休んで、新しいアイデアを育てる時間にしてくださいね！\n来週も一緒に頑張りましょう！', inline: false }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('週間振り返りエラー:', error);
    }
}

// 5. 月間目標設定
async function sendMonthlyGoalSetting(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const lastMonthStats = await calculatePeriodStatistics(
            moment().subtract(1, 'month').startOf('month'),
            moment().subtract(1, 'month').endOf('month')
        );

        const monthName = moment().format('YYYY年MM月');
        const suggestedMonthlyGoal = Math.max(lastMonthStats.totalChars * 1.2, 5000);

        const embed = new EmbedBuilder()
            .setColor(0x1e90ff)
            .setTitle(`🗓️ ${monthName}の始まりです！`)
            .addFields(
                { name: '📊 先月の実績', value: `✍️ 総執筆字数: ${lastMonthStats.totalChars.toLocaleString()}字\n📚 完了作品: ${lastMonthStats.completedWorks}作品\n🔥 最長連続: ${lastMonthStats.writingStreak}日\n📈 平均字数: ${lastMonthStats.averageChars}字/日`, inline: false },
                { name: '🎯 今月の目標提案', value: `• 月間${suggestedMonthlyGoal.toLocaleString()}字を目指す\n• 短編作品を1作品完成させる\n• 新しいジャンルに挑戦してみる\n• 毎日執筆チャレンジ`, inline: false },
                { name: '🌟 新月のメッセージ', value: '新しい月は新しい可能性の始まりです！\n今月はどんな素晴らしい物語が生まれるでしょうか？', inline: false }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('月間目標設定エラー:', error);
    }
}

// 6. 特別通知（連続記録・目標達成）
async function sendSpecialNotifications(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        // 連続執筆記録チェック
        await checkConsecutiveWritingAchievements(client, channel);
        
        // 目標達成チェック
        await checkGoalAchievements(client, channel);
    } catch (error) {
        console.error('特別通知エラー:', error);
    }
}

// 連続執筆記録チェック
async function checkConsecutiveWritingAchievements(client, channel) {
    const allProgressData = await getAllProgressData();
    if (allProgressData.length === 0) return;

    // 日付別に集計
    const dailyTotals = {};
    allProgressData.forEach(entry => {
        if (!dailyTotals[entry.date]) {
            dailyTotals[entry.date] = 0;
        }
        dailyTotals[entry.date] += entry.chars;
    });

    // 連続日数計算
    const sortedDates = Object.keys(dailyTotals).sort();
    let currentStreak = 0;
    let lastDate = null;

    for (const date of sortedDates.reverse()) {
        const currentDate = moment(date);
        if (!lastDate || lastDate.diff(currentDate, 'days') === 1) {
            if (dailyTotals[date] > 0) {
                currentStreak++;
            } else {
                break;
            }
        } else {
            break;
        }
        lastDate = currentDate;
    }

    // 記念日チェック
    const milestones = [7, 14, 30, 50, 100];
    if (milestones.includes(currentStreak)) {
        const embed = new EmbedBuilder()
            .setColor(0xffd700)
            .setTitle(`🔥 素晴らしい！連続執筆${currentStreak}日達成！`)
            .setDescription(`🏆 あなたの執筆が立派な習慣になっています！\n📈 この調子で続けると、さらに大きな成果が待っています！`)
            .addFields(
                { name: '🌟 達成レベル', value: getStreakLevel(currentStreak), inline: true },
                { name: '💪 継続の力', value: '毎日の小さな積み重ねが、大きな作品を生み出します！', inline: false }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    }
}

// 目標達成チェック
async function checkGoalAchievements(client, channel) {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) return;

        const today = moment().format('YYYY-MM-DD');

        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            const title = row[1];
            const targetChars = parseInt(row[5]) || 0;
            const totalChars = parseInt(row[10]) || 0;
            const status = row[9];
            const completedDate = row[8];

            // 今日完了した作品をチェック
            if (status === '完了' && completedDate === today && targetChars > 0) {
                const achievementRate = Math.round((totalChars / targetChars) * 100);
                
                const embed = new EmbedBuilder()
                    .setColor(0x00ff00)
                    .setTitle('🎉 目標達成おめでとうございます！')
                    .addFields(
                        { name: '✅ 完成作品', value: `**${title}**`, inline: true },
                        { name: '📝 最終字数', value: `${totalChars.toLocaleString()}字`, inline: true },
                        { name: '🎯 達成率', value: `${achievementRate}%`, inline: true }
                    )
                    .setTimestamp();

                if (achievementRate >= 100) {
                    embed.setDescription('🌟 目標字数を達成しての完成です！計画的な執筆の成果ですね！');
                } else {
                    embed.setDescription('📚 コンパクトに仕上げた作品の完成です！質の高い執筆でしたね！');
                }

                embed.addFields({ name: '🎊 お祝いメッセージ', value: '素晴らしい達成です！次の作品も楽しみにしています！', inline: false });

                await channel.send({ embeds: [embed] });
            }
        }
    } catch (error) {
        console.error('目標達成チェックエラー:', error);
    }
}

// 既存の関数たち
async function sendDailyReminder(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const activeWorks = await getActiveWorks();

        if (activeWorks.length > 0) {
            const embed = new EmbedBuilder()
                .setColor(0x00ff00)
                .setTitle('🌙 今日の執筆はいかがでしたか？')
                .setDescription('進捗報告をお待ちしています！\n`/進捗報告`コマンドで今日の成果を記録してくださいね。')
                .setTimestamp();

            activeWorks.forEach(work => {
                embed.addFields({
                    name: work.title,
                    value: `締切まで${work.daysLeft}日 | 進捗率: ${work.progress}%`,
                    inline: true
                });
            });

            await channel.send({ embeds: [embed] });
        }
    } catch (error) {
        console.error('日次リマインダーエラー:', error);
    }
}

// ユーティリティ関数群
async function getActiveWorks() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) return [];

        const activeWorks = [];
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row[9] === '着手中') {
                const deadline = moment(row[2], 'YYYY-MM-DD');
                const daysLeft = deadline.diff(moment(), 'days');
                const progress = Math.round((parseInt(row[10]) || 0) / (parseInt(row[5]) || 1) * 100);

                activeWorks.push({
                    title: row[1],
                    daysLeft: daysLeft,
                    progress: progress
                });
            }
        }

        return activeWorks;
    } catch (error) {
        console.error('作品取得エラー:', error);
        return [];
    }
}

async function getUrgentWorks() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) return [];

        const urgentWorks = [];
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row[9] === '着手中') {
                const deadline = moment(row[2], 'YYYY-MM-DD');
                const daysLeft = deadline.diff(moment(), 'days');
                
                if (daysLeft <= 3) {
                    const targetChars = parseInt(row[5]) || 0;
                    const totalChars = parseInt(row[10]) || 0;
                    const progress = targetChars > 0 ? Math.round((totalChars / targetChars) * 100) : 0;
                    const remainingChars = Math.max(0, targetChars - totalChars);
                    const requiredDailyChars = daysLeft > 0 ? Math.ceil(remainingChars / daysLeft) : remainingChars;

                    urgentWorks.push({
                        title: row[1],
                        daysLeft: daysLeft,
                        progress: progress,
                        remainingChars: remainingChars,
                        requiredDailyChars: requiredDailyChars
                    });
                }
            }
        }

        return urgentWorks;
    } catch (error) {
        console.error('緊急作品取得エラー:', error);
        return [];
    }
}

function getMorningTips() {
    const tips = [
        '書き始める前に、前回どこまで書いたかを軽く読み返してみましょう',
        '今日の目標を具体的に決めてから執筆を始めると集中できます',
        '詰まったときは、キャラクターの気持ちを考えてみましょう',
        '短時間でも毎日続けることが、大きな成果につながります',
        '完璧を求めすぎず、まずは書き切ることを重視しましょう',
        '執筆前に5分間の瞑想や深呼吸で心を整えてみませんか',
        '今日はどのシーンを書くか、事前に決めておくとスムーズです',
        'プロットに悩んだら、「もしも」を使って展開を考えてみましょう'
    ];
    
    return tips[Math.floor(Math.random() * tips.length)];
}

function getStreakLevel(streak) {
    if (streak >= 100) return '🏆 レジェンド執筆者';
    if (streak >= 50) return '🥇 マスター執筆者';
    if (streak >= 30) return '🥈 エキスパート執筆者';
    if (streak >= 14) return '🥉 上級執筆者';
    if (streak >= 7) return '📝 中級執筆者';
    return '✍️ 初級執筆者';
}

module.exports = {
    setupCronJobs
};
