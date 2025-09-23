const { EmbedBuilder } = require('discord.js');
const moment = require('moment');
const { google } = require('googleapis');
const { findWorkById, getNextWorkId, createWorkSheet, updateStatistics } = require('../utils/database');

// 共通のエラーハンドリング関数
async function safeReply(interaction, content, options = {}) {
    try {
        if (!interaction.isRepliable()) {
            console.log('インタラクションが応答不可能な状態です');
            return false;
        }

        if (interaction.deferred && !interaction.replied) {
            if (typeof content === 'string') {
                await interaction.editReply({ content, ...options });
            } else {
                await interaction.editReply({ ...content, ...options });
            }
        } else if (!interaction.replied && !interaction.deferred) {
            if (typeof content === 'string') {
                await interaction.reply({ content, ephemeral: true, ...options });
            } else {
                await interaction.reply({ ephemeral: true, ...content, ...options });
            }
        } else {
            console.log('インタラクションは既に処理済みです');
            return false;
        }
        return true;
    } catch (error) {
        console.error('レスポンス送信エラー:', error.message);
        return false;
    }
}

// Google Sheets設定を毎回新しく作成する関数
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

// recordWorkTime ヘルパー関数（並行処理対応）
async function recordWorkTime(workTitle, date, timeMinutes, workContent) {
    try {
        const sheets = getSheets();
        const timeSheetName = `${workTitle}_時間記録`;

        // シート存在確認と作成を高速化
        let sheetExists = true;
        try {
            await sheets.spreadsheets.values.get({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `${timeSheetName}!A1:A1`,
            });
        } catch (error) {
            if (error.code === 400) {
                sheetExists = false;
            } else {
                throw error;
            }
        }

        if (!sheetExists) {
            await sheets.spreadsheets.batchUpdate({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                resource: {
                    requests: [{
                        addSheet: {
                            properties: {
                                title: timeSheetName,
                                sheetType: 'GRID',
                                gridProperties: { rowCount: 1000, columnCount: 10 }
                            }
                        }
                    }]
                }
            });

            await sheets.spreadsheets.values.update({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `${timeSheetName}!A1:D1`,
                valueInputOption: 'RAW',
                resource: { values: [['日付', '作業時間(分)', '作業内容', '累計時間(分)']] }
            });
        }

        // 既存データ取得と累計計算
        const timeResponse = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `${timeSheetName}!A:D`,
        });

        let totalTime = timeMinutes;
        if (timeResponse.data.values && timeResponse.data.values.length > 1) {
            const lastRow = timeResponse.data.values[timeResponse.data.values.length - 1];
            const lastTotal = parseInt(lastRow[3]) || 0;
            totalTime = lastTotal + timeMinutes;
        }

        await sheets.spreadsheets.values.append({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `${timeSheetName}!A:D`,
            valueInputOption: 'RAW',
            resource: { values: [[date, timeMinutes, workContent, totalTime]] }
        });

    } catch (error) {
        console.error('時間記録エラー:', error);
        // エラーが発生しても進捗報告は成功として扱う
    }
}

// 作品登録処理
async function handleWorkRegistration(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        const title = interaction.options.getString('タイトル');
        const deadline = interaction.options.getString('締切日');
        const theme = interaction.options.getString('テーマ') || '';
        const charLimit = interaction.options.getInteger('字数制限') || '';
        const targetChars = interaction.options.getInteger('目標字数') || '';
        const memo = interaction.options.getString('備考') || '';

        // 日付形式チェック
        if (!moment(deadline, 'YYYY-MM-DD', true).isValid()) {
            await safeReply(interaction, '❌ 締切日は YYYY-MM-DD 形式で入力してください。（例: 2025-07-01）');
            return;
        }

        // 次のIDを取得
        const nextId = await getNextWorkId();

        // スプレッドシートに登録
        const sheets = getSheets();
        const today = moment().format('YYYY-MM-DD');
        const values = [
            [nextId, title, deadline, theme, charLimit, targetChars, memo, today, '', '未着手', 0]
        ];

        await sheets.spreadsheets.values.append({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
            valueInputOption: 'RAW',
            resource: { values }
        });

        // 成功メッセージ
        const embed = new EmbedBuilder()
            .setColor(0x00ff00)
            .setTitle('✅ 作品登録完了')
            .addFields(
                { name: 'タイトル', value: title, inline: true },
                { name: '締切日', value: deadline, inline: true },
                { name: 'ID', value: nextId.toString(), inline: true }
            )
            .setTimestamp();

        if (theme) embed.addFields({ name: 'テーマ', value: theme, inline: true });
        if (charLimit) embed.addFields({ name: '字数制限', value: charLimit.toString(), inline: true });
        if (targetChars) embed.addFields({ name: '目標字数', value: targetChars.toString(), inline: true });
        if (memo) embed.addFields({ name: '備考', value: memo, inline: false });

        await safeReply(interaction, { embeds: [embed] });

    } catch (error) {
        console.error('作品登録エラー:', error);
        await safeReply(interaction, '❌ 作品登録中にエラーが発生しました。');
    }
}

// 作品一覧表示
async function handleWorkList(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) {
            await safeReply(interaction, '📚 登録されている作品はありません。');
            return;
        }

        const embed = new EmbedBuilder()
            .setColor(0x0099ff)
            .setTitle('📚 作品一覧')
            .setTimestamp();

        let description = '';

        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            const id = row[0];
            const title = row[1];
            const deadline = row[2];
            const status = row[9] || '未着手';
            const progress = row[10] || 0;
            const targetChars = row[5] || 0;

            // 締切までの日数計算
            const deadlineDate = moment(deadline, 'YYYY-MM-DD');
            const today = moment();
            const daysLeft = deadlineDate.diff(today, 'days');

            let statusEmoji = '';
            switch (status) {
                case '未着手': statusEmoji = '⏸️'; break;
                case '着手中': statusEmoji = '✍️'; break;
                case '完了': statusEmoji = '✅'; break;
                default: statusEmoji = '❓'; break;
            }

            let deadlineText = '';
            if (daysLeft > 0) {
                deadlineText = `あと${daysLeft}日`;
            } else if (daysLeft === 0) {
                deadlineText = '今日が締切';
            } else {
                deadlineText = `${Math.abs(daysLeft)}日経過`;
            }

            const progressRate = targetChars > 0 ? Math.round((progress / targetChars) * 100) : 0;

            description += `${statusEmoji} **${title}** (ID: ${id})\n`;
            description += `📅 ${deadline} (${deadlineText}) | 進捗: ${progressRate}%\n\n`;
        }

        embed.setDescription(description);
        await safeReply(interaction, { embeds: [embed] });

    } catch (error) {
        console.error('作品一覧取得エラー:', error);
        await safeReply(interaction, '❌ 作品一覧の取得中にエラーが発生しました。');
    }
}

// ステータス変更処理（修正版 - オートコンプリート対応）
async function handleStatusChange(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        // 正しいオプション取得方法
        const workIdStr = interaction.options.getString('作品'); // 文字列として取得
        const newStatus = interaction.options.getString('ステータス');
        
        // デバッグログ
        console.log('受信したオプション:', {
            作品: workIdStr,
            ステータス: newStatus
        });

        if (!workIdStr) {
            console.error('作品オプションが取得できませんでした');
            await safeReply(interaction, '❌ 作品が正しく選択されませんでした。もう一度お試しください。');
            return;
        }

        const workId = parseInt(workIdStr);
        if (isNaN(workId)) {
            console.error('作品IDの変換に失敗:', workIdStr);
            await safeReply(interaction, '❌ 作品IDが正しくありません。作品を再選択してください。');
            return;
        }

        console.log(`処理開始: 作品ID=${workId}, 新ステータス=${newStatus}`);

        // 作品を検索
        const workData = await findWorkById(workId);
        if (!workData) {
            console.error(`作品が見つかりません: ID=${workId}`);
            await safeReply(interaction, `❌ ID ${workId} の作品が見つかりません。\n\n作品一覧を確認してください: \`/作品一覧\``);
            return;
        }

        console.log(`作品情報取得成功: ${workData.title} (現在: ${workData.status})`);

        const oldStatus = workData.status;
        const title = workData.title;
        const sheets = getSheets();

        // 複数の更新を並列実行
        const updatePromises = [
            sheets.spreadsheets.values.update({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `作品管理!J${workData.rowIndex}`,
                valueInputOption: 'RAW',
                resource: { values: [[newStatus]] }
            })
        ];

        // 完了日更新（完了時のみ）
        if (newStatus === '完了') {
            const today = moment().format('YYYY-MM-DD');
            updatePromises.push(
                sheets.spreadsheets.values.update({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `作品管理!I${workData.rowIndex}`,
                    valueInputOption: 'RAW',
                    resource: { values: [[today]] }
                })
            );
        }

        // 着手中になった場合、個別シートを作成
        if (newStatus === '着手中' && oldStatus !== '着手中') {
            updatePromises.push(
                createWorkSheet(workId, title, workData.targetChars)
            );
        }

        console.log('Google Sheets更新開始...');
        // すべての更新を並列実行
        await Promise.all(updatePromises);
        console.log('Google Sheets更新完了');

        // 成功メッセージ
        const embed = new EmbedBuilder()
            .setColor(newStatus === '完了' ? 0xffd700 : 0x00ff00)
            .setTitle(`${newStatus === '完了' ? '🎉' : '✅'} ステータス変更完了`)
            .addFields(
                { name: '作品', value: title, inline: true },
                { name: '変更', value: `${oldStatus} → ${newStatus}`, inline: true }
            )
            .setTimestamp();

        if (newStatus === '完了') {
            embed.setDescription('🎊 おめでとうございます！作品が完了しました！素晴らしい達成です！');
        } else if (newStatus === '着手中') {
            embed.setDescription('✍️ 執筆開始ですね！頑張ってください！個別の進捗管理シートを作成しました。');
        }

        await safeReply(interaction, { embeds: [embed] });
        console.log('ステータス変更レスポンス送信完了');

    } catch (error) {
        console.error('ステータス変更エラー:', error);
        await safeReply(interaction, `❌ ステータス変更中にエラーが発生しました。\n\nエラー詳細: ${error.message}`);
    }
}

// 進捗報告処理（修正版 - オートコンプリート対応）
async function handleProgressReport(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        // 正しいオプション取得
        const workIdStr = interaction.options.getString('作品'); // 文字列として取得
        const todayChars = interaction.options.getInteger('字数');
        const workTime = interaction.options.getInteger('作業時間') || 0;
        const progressType = interaction.options.getString('進捗種別') || '執筆';
        const memo = interaction.options.getString('メモ') || '';

        console.log(`進捗報告開始: 作品選択=${workIdStr}, 字数=${todayChars}, 時間=${workTime}`);

        if (!workIdStr) {
            await safeReply(interaction, '❌ 作品が正しく選択されませんでした。もう一度お試しください。');
            return;
        }

        const workId = parseInt(workIdStr);
        if (isNaN(workId)) {
            await safeReply(interaction, '❌ 作品IDが正しくありません。作品を再選択してください。');
            return;
        }

        // 作品を検索
        const workData = await findWorkById(workId);
        if (!workData) {
            await safeReply(interaction, `❌ 選択された作品が見つかりません。`);
            return;
        }

        if (workData.status !== '着手中') {
            await safeReply(interaction, '❌ この作品は「着手中」ステータスではありません。\n\n`/ステータス変更` で「着手中」に変更してから進捗報告をしてください。');
            return;
        }

        const title = workData.title;
        const targetChars = workData.targetChars || 0;
        const currentTotal = workData.totalChars || 0;
        const newTotal = currentTotal + todayChars;

        const sheets = getSheets();
        const today = moment().format('YYYY-MM-DD');
        const progressRate = targetChars > 0 ? Math.round((newTotal / targetChars) * 100) : 0;

        console.log(`作品情報: タイトル=${title}, 現在字数=${currentTotal}, 新総字数=${newTotal}`);

        // 進捗データを追加
        try {
            console.log('進捗データ追加開始');
            await sheets.spreadsheets.values.append({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `'${title}'!A:G`,
                valueInputOption: 'RAW',
                resource: { 
                    values: [[today, todayChars, newTotal, progressRate, memo, progressType, workTime]]
                }
            });
            console.log('進捗データ追加完了');
        } catch (appendError) {
            console.error('進捗データ追加エラー:', appendError);
            // シートを再作成して再試行
            console.log('シート再作成して再試行');
            await createWorkSheet(workId, title, targetChars);
            
            await sheets.spreadsheets.values.append({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `'${title}'!A:G`,
                valueInputOption: 'RAW',
                resource: { 
                    values: [[today, todayChars, newTotal, progressRate, memo, progressType, workTime]]
                }
            });
            console.log('再試行で進捗データ追加完了');
        }

        // 並行処理で他の更新を実行
        const updatePromises = [];

        // 作品管理シートの総字数更新
        updatePromises.push(
            sheets.spreadsheets.values.update({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `作品管理!K${workData.rowIndex}`,
                valueInputOption: 'RAW',
                resource: { values: [[newTotal]] }
            }).then(() => console.log('作品管理シート更新完了'))
        );

        // 統計更新
        updatePromises.push(
            updateStatistics(today, todayChars, progressType)
                .then(() => console.log('統計更新完了'))
        );

        // 時間記録（ある場合のみ）
        if (workTime > 0) {
            updatePromises.push(
                recordWorkTime(title, today, workTime, `${progressType}作業: ${memo}`)
                    .then(() => console.log('時間記録完了'))
            );
        }

        // すべての更新を並行実行
        await Promise.all(updatePromises);
        console.log('全ての更新処理完了');

        // 簡潔なレスポンス
        const typeEmoji = {
            '執筆': '✍️', 'プロット作成': '🗺️', 'キャラ設定': '👤',
            'リサーチ': '🔍', '推敲・校正': '✏️', 'アイデア出し': '💡', 'その他': '⚡'
        };

        let encouragement = '';
        if (todayChars > 0) {
            if (progressRate >= 100) {
                encouragement = '🎉 目標達成おめでとうございます！';
            } else if (progressRate >= 75) {
                encouragement = '🔥 もうすぐゴールですね！';
            } else if (progressRate >= 50) {
                encouragement = '💪 順調に進んでいます！';
            } else {
                encouragement = '📝 今日も執筆お疲れ様でした！';
            }
        } else {
            encouragement = `${progressType}作業お疲れ様でした！`;
        }

        const embed = new EmbedBuilder()
            .setColor(todayChars > 0 ? 0x00ff00 : 0x4ecdc4)
            .setTitle(`${typeEmoji[progressType] || '📝'} 進捗報告受理`)
            .setDescription(encouragement)
            .addFields(
                { name: '作品', value: title, inline: true },
                { name: '進捗種別', value: progressType, inline: true },
                { name: '今日の字数', value: `${todayChars}字`, inline: true }
            )
            .setTimestamp();

        // 時間情報
        if (workTime > 0) {
            const timeHour = Math.floor(workTime / 60);
            const timeMin = workTime % 60;
            let timeDisplay = timeHour > 0 ? `${timeHour}時間${timeMin}分` : `${timeMin}分`;
            embed.addFields({ name: '作業時間', value: timeDisplay, inline: true });

            if (todayChars > 0) {
                const efficiency = Math.round(todayChars / (workTime / 60));
                embed.addFields({ name: '執筆効率', value: `${efficiency}字/時間`, inline: true });
            }
        }

        // 字数関連情報
        if (todayChars > 0) {
            embed.addFields(
                { name: '総字数', value: `${newTotal}字`, inline: true },
                { name: '進捗率', value: `${progressRate}%`, inline: true }
            );
            
            if (targetChars > 0) {
                embed.addFields({ name: '残り', value: `${Math.max(0, targetChars - newTotal)}字`, inline: true });
            }
        } else {
            embed.addFields(
                { name: '現在の総字数', value: `${currentTotal}字`, inline: true }
            );
        }

        if (memo) {
            embed.addFields({ name: 'メモ', value: memo, inline: false });
        }

        await safeReply(interaction, { embeds: [embed] });
        console.log('進捗報告レスポンス送信完了');

    } catch (error) {
        console.error('進捗報告エラー:', error);
        
        const errorMessage = '❌ 進捗報告中にエラーが発生しました。\n\n' +
                            '• 作品が「着手中」ステータスか確認してください\n' +
                            '• しばらく待ってから再度お試しください';
        await safeReply(interaction, errorMessage);
    }
}

// 作業時間記録処理
async function handleTimeRecord(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        const workIdStr = interaction.options.getString('作品');
        const workId = parseInt(workIdStr);
        const workTime = interaction.options.getInteger('時間');
        const workContent = interaction.options.getString('作業内容') || '';

        // 作品を検索
        const workData = await findWorkById(workId);
        if (!workData) {
            await safeReply(interaction, `❌ 選択された作品が見つかりません。`);
            return;
        }

        if (workData.status !== '着手中') {
            await safeReply(interaction, '❌ この作品は「着手中」ステータスではありません。');
            return;
        }

        const title = workData.title;
        const sheets = getSheets();
        const today = moment().format('YYYY-MM-DD');
        const timeHour = Math.floor(workTime / 60);
        const timeMin = workTime % 60;

        // 時間記録用シートが存在するかチェック & 作成
        const timeSheetName = `${title}_時間記録`;
        try {
            await sheets.spreadsheets.values.get({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `${timeSheetName}!A1`,
            });
        } catch (error) {
            if (error.code === 400) {
                // シートが存在しない場合、作成
                await sheets.spreadsheets.batchUpdate({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    resource: {
                        requests: [{
                            addSheet: {
                                properties: {
                                    title: timeSheetName,
                                    sheetType: 'GRID',
                                    gridProperties: {
                                        rowCount: 1000,
                                        columnCount: 10
                                    }
                                }
                            }
                        }]
                    }
                });

                // ヘッダー追加
                await sheets.spreadsheets.values.update({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `${timeSheetName}!A1:D1`,
                    valueInputOption: 'RAW',
                    resource: { 
                        values: [['日付', '作業時間(分)', '作業内容', '累計時間(分)']]
                    }
                });
            }
        }

        // 累計時間を計算
        const timeResponse = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `${timeSheetName}!A:D`,
        });

        let totalTime = workTime;
        if (timeResponse.data.values && timeResponse.data.values.length > 1) {
            const lastRow = timeResponse.data.values[timeResponse.data.values.length - 1];
            const lastTotal = parseInt(lastRow[3]) || 0;
            totalTime = lastTotal + workTime;
        }

        // 時間記録を追加
        await sheets.spreadsheets.values.append({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `${timeSheetName}!A:D`,
            valueInputOption: 'RAW',
            resource: { 
                values: [[today, workTime, workContent, totalTime]]
            }
        });

        // 成功メッセージ
        const embed = new EmbedBuilder()
            .setColor(0x00ff00)
            .setTitle('⏱️ 作業時間記録完了')
            .addFields(
                { name: '作品', value: title, inline: true },
                { name: '作業時間', value: `${timeHour}時間${timeMin}分`, inline: true },
                { name: '累計時間', value: `${Math.floor(totalTime / 60)}時間${totalTime % 60}分`, inline: true }
            )
            .setTimestamp();

        if (workContent) {
            embed.addFields({ name: '作業内容', value: workContent, inline: false });
        }

        // 効率性の簡単な分析を追加
        if (totalTime >= 60) {
            const efficiency = Math.round((workData.totalChars || 0) / (totalTime / 60));
            embed.addFields({ 
                name: '📊 執筆効率', 
                value: `約${efficiency}字/時間`, 
                inline: true 
            });
        }

        await safeReply(interaction, { embeds: [embed] });

    } catch (error) {
        console.error('時間記録エラー:', error);
        await safeReply(interaction, '❌ 時間記録中にエラーが発生しました。');
    }
}

// 進捗履歴表示処理
async function handleProgressHistory(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        const workIdStr = interaction.options.getString('作品');
        const workId = parseInt(workIdStr);
        const limit = interaction.options.getInteger('表示件数') || 10;
        const period = interaction.options.getString('期間') || '全期間';

        // 作品を検索
        const workData = await findWorkById(workId);
        if (!workData) {
            await safeReply(interaction, `❌ 選択された作品が見つかりません。`);
            return;
        }

        const title = workData.title;
        const sheets = getSheets();

        console.log(`進捗履歴取得開始: 作品「${title}」`);

        // 個別シートから進捗履歴を取得
        let response;
        try {
            response = await sheets.spreadsheets.values.get({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `'${title}'!A:G`,
            });
            console.log(`シートデータ取得成功: ${response.data.values?.length || 0}行`);
        } catch (error) {
            console.error('シート取得エラー:', error);
            if (error.code === 400 || error.message?.includes('Unable to parse range')) {
                await safeReply(interaction, `❌ 作品「${title}」の進捗シートが見つかりません。\n\nまだ進捗報告がされていない可能性があります。\n\`/進捗報告\` で進捗を記録してください。`);
                return;
            }
            throw error;
        }

        const rows = response.data.values;
        console.log(`取得した行数: ${rows?.length || 0}`);

        // ヘッダー行を除いてデータ行のみ抽出
        if (!rows || rows.length <= 3) {
            await safeReply(interaction, `📝 作品「${title}」の進捗報告はまだありません。\n\n\`/進捗報告\` で最初の進捗を記録してください。`);
            return;
        }

        // 4行目以降のデータを取得し、日付が有効なもののみフィルタ
        let dataRows = rows.slice(3).filter(row => {
            const date = row[0];
            return date && moment(date, 'YYYY-MM-DD', true).isValid();
        });

        console.log(`有効なデータ行数: ${dataRows.length}`);

        if (dataRows.length === 0) {
            await safeReply(interaction, `📝 作品「${title}」の有効な進捗データがありません。\n\n進捗データに問題がある可能性があります。\n新しく \`/進捗報告\` を実行してください。`);
            return;
        }

        // 期間フィルタリング
        let filteredRows = dataRows;
        if (period !== '全期間') {
            let startDate, endDate;

            switch (period) {
                case '今週':
                    startDate = moment().startOf('week');
                    endDate = moment().endOf('week');
                    break;
                case '今月':
                    startDate = moment().startOf('month');
                    endDate = moment().endOf('month');
                    break;
                case '先週':
                    startDate = moment().subtract(1, 'week').startOf('week');
                    endDate = moment().subtract(1, 'week').endOf('week');
                    break;
                case '先月':
                    startDate = moment().subtract(1, 'month').startOf('month');
                    endDate = moment().subtract(1, 'month').endOf('month');
                    break;
            }

            filteredRows = dataRows.filter(row => {
                const rowDate = moment(row[0], 'YYYY-MM-DD');
                return rowDate.isBetween(startDate, endDate, null, '[]');
            });

            console.log(`期間フィルタ後: ${filteredRows.length}行 (期間: ${period})`);
        }

        // 最新順にソート
        filteredRows.sort((a, b) => moment(b[0]).unix() - moment(a[0]).unix());

        // 表示件数で制限
        const displayRows = filteredRows.slice(0, limit);

        if (displayRows.length === 0) {
            await safeReply(interaction, `📝 指定された期間「${period}」の進捗報告はありません。\n\n別の期間を指定するか、\`/進捗報告\` で新しい進捗を記録してください。`);
            return;
        }

        // 統計計算
        const totalReports = displayRows.length;
        const totalChars = displayRows.reduce((sum, row) => sum + (parseInt(row[1]) || 0), 0);
        const totalTime = displayRows.reduce((sum, row) => sum + (parseInt(row[6]) || 0), 0);
        const progressTypes = {};
        displayRows.forEach(row => {
            const type = row[5] || '執筆';
            progressTypes[type] = (progressTypes[type] || 0) + 1;
        });

        // Embed作成
        const embed = new EmbedBuilder()
            .setColor(0x0099ff)
            .setTitle(`📊 進捗履歴 - ${title}`)
            .setDescription(`期間: ${period} | 表示件数: ${totalReports}件`)
            .setTimestamp();

        // 統計情報
        const typeList = Object.entries(progressTypes)
            .map(([type, count]) => `${type}: ${count}回`)
            .join('\n');

        let statisticsText = `合計字数: ${totalChars.toLocaleString()}字\n平均: ${Math.round(totalChars / totalReports)}字/回\n\n【作業種別】\n${typeList}`;
        
        // 時間統計も追加
        if (totalTime > 0) {
            const totalHours = Math.floor(totalTime / 60);
            const totalMinutes = totalTime % 60;
            const avgTime = Math.round(totalTime / totalReports);
            statisticsText += `\n\n⏰ **時間統計**\n合計時間: ${totalHours}時間${totalMinutes}分\n平均: ${avgTime}分/回`;
            
            if (totalChars > 0) {
                const efficiency = Math.round(totalChars / (totalTime / 60));
                statisticsText += `\n執筆効率: ${efficiency}字/時間`;
            }
        }

        embed.addFields(
            { name: '📈 期間統計', value: statisticsText, inline: false }
        );

        // 進捗履歴詳細表示
        let historyText = '';
        const displayLimit = Math.min(displayRows.length, 15);
        
        for (let i = 0; i < displayLimit; i++) {
            const row = displayRows[i];
            const date = moment(row[0]).format('MM/DD');
            const chars = parseInt(row[1]) || 0;
            const totalCharsRow = parseInt(row[2]) || 0;
            const progressRate = parseInt(row[3]) || 0;
            const memo = row[4] || '';
            const progressType = row[5] || '執筆';
            const workTime = parseInt(row[6]) || 0;

            const typeEmoji = {
                '執筆': '✍️', 'プロット作成': '🗺️', 'キャラ設定': '👤',
                'リサーチ': '🔍', '推敲・校正': '✏️', 'アイデア出し': '💡', 'その他': '⚡'
            };

            let lineText = `${typeEmoji[progressType] || '📝'} **${date}** - ${chars}字`;
            
            // 時間情報を表示
            if (workTime > 0) {
                const timeHour = Math.floor(workTime / 60);
                const timeMin = workTime % 60;
                if (timeHour > 0) {
                    lineText += ` (${timeHour}h${timeMin}m)`;
                } else {
                    lineText += ` (${timeMin}m)`;
                }
            }
            
            if (chars > 0) {
                lineText += ` (計${totalCharsRow.toLocaleString()}字, ${progressRate}%)`;
            }
            if (memo) {
                lineText += `\n　💭 ${memo.length > 30 ? memo.substring(0, 30) + '...' : memo}`;
            }
            
            historyText += lineText + '\n\n';
        }

        // 履歴が表示制限を超える場合の注記
        if (displayRows.length > 15) {
            historyText += `... 他${displayRows.length - 15}件の報告があります`;
        }

        embed.addFields({ name: '📝 進捗履歴', value: historyText, inline: false });

        await safeReply(interaction, { embeds: [embed] });

        console.log(`進捗履歴表示完了: ${displayRows.length}件表示`);

    } catch (error) {
        console.error('進捗履歴取得エラー:', error);
        await safeReply(interaction, '❌ 進捗履歴の取得中にエラーが発生しました。\n\nスプレッドシートの接続に問題がある可能性があります。\nしばらく待ってから再度お試しください。');
    }
}

// 進捗グラフ表示処理
async function handleProgressGraph(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        const workIdStr = interaction.options.getString('作品');
        const workId = parseInt(workIdStr);
        const period = interaction.options.getString('期間') || '今月';

        // 作品を検索
        const workData = await findWorkById(workId);
        if (!workData) {
            await safeReply(interaction, `❌ 選択された作品が見つかりません。`);
            return;
        }

        const title = workData.title;
        const targetChars = workData.targetChars || 0;
        const sheets = getSheets();

        // 進捗データ取得
        let response;
        try {
            response = await sheets.spreadsheets.values.get({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `${title}!A:F`,
            });
        } catch (error) {
            if (error.code === 400) {
                await safeReply(interaction, `❌ 作品「${title}」の進捗データが見つかりません。`);
                return;
            }
            throw error;
        }

        const rows = response.data.values;
        if (!rows || rows.length <= 3) {
            await safeReply(interaction, `📊 作品「${title}」の進捗データがありません。`);
            return;
        }

        // データ行のみ抽出
        const dataRows = rows.slice(3).filter(row => row[0] && moment(row[0], 'YYYY-MM-DD', true).isValid());

        // 期間フィルタリング
        let startDate, endDate;

        switch (period) {
            case '今週':
                startDate = moment().startOf('week');
                endDate = moment().endOf('week');
                break;
            case '今月':
                startDate = moment().startOf('month');
                endDate = moment().endOf('month');
                break;
            case '過去30日':
                startDate = moment().subtract(30, 'days');
                endDate = moment();
                break;
            case '全期間':
                if (dataRows.length > 0) {
                    startDate = moment(dataRows[0][0]);
                    endDate = moment();
                } else {
                    startDate = moment();
                    endDate = moment();
                }
                break;
        }

        const filteredRows = dataRows.filter(row => {
            const rowDate = moment(row[0], 'YYYY-MM-DD');
            return rowDate.isBetween(startDate, endDate, null, '[]');
        });

        if (filteredRows.length === 0) {
            await safeReply(interaction, `📊 指定期間「${period}」の進捗データがありません。`);
            return;
        }

        // 日別集計
        const dailyData = {};
        filteredRows.forEach(row => {
            const date = row[0];
            const chars = parseInt(row[1]) || 0;
            const totalChars = parseInt(row[2]) || 0;
            
            if (!dailyData[date]) {
                dailyData[date] = { chars: 0, totalChars: 0 };
            }
            dailyData[date].chars += chars;
            dailyData[date].totalChars = Math.max(dailyData[date].totalChars, totalChars);
        });

        // 簡易グラフ作成
        const embed = new EmbedBuilder()
            .setColor(0x4ecdc4)
            .setTitle(`📊 進捗グラフ - ${title}`)
            .setDescription(`期間: ${period}`)
            .setTimestamp();

        let graphText = '';
        const maxChars = Math.max(...Object.values(dailyData).map(d => d.chars));
        const scale = maxChars > 0 ? 20 / maxChars : 1; // 最大20文字幅

        Object.entries(dailyData)
            .sort(([a], [b]) => moment(a).unix() - moment(b).unix())
            .slice(-14) // 最新14日分
            .forEach(([date, data]) => {
                const barLength = Math.max(1, Math.round(data.chars * scale));
                const bar = '█'.repeat(barLength);
                const dateStr = moment(date).format('MM/DD');
                const progressRate = targetChars > 0 ? Math.round((data.totalChars / targetChars) * 100) : 0;
                
                graphText += `${dateStr} ${bar} ${data.chars}字`;
                if (targetChars > 0) {
                    graphText += ` (${progressRate}%)`;
                }
                graphText += '\n';
            });

        if (graphText) {
            embed.addFields({ name: '📈 日別執筆字数', value: `\`\`\`${graphText}\`\`\``, inline: false });
        }

        // 統計情報
        const totalPeriodChars = Object.values(dailyData).reduce((sum, d) => sum + d.chars, 0);
        const avgChars = Math.round(totalPeriodChars / Object.keys(dailyData).length);
        const maxDayChars = Math.max(...Object.values(dailyData).map(d => d.chars));
        
        embed.addFields({
            name: '📊 期間統計',
            value: `合計: ${totalPeriodChars.toLocaleString()}字\n平均: ${avgChars}字/日\n最高: ${maxDayChars}字/日`,
            inline: true
        });

        if (targetChars > 0) {
            const currentTotal = Math.max(...Object.values(dailyData).map(d => d.totalChars));
            const progressRate = Math.round((currentTotal / targetChars) * 100);
            embed.addFields({
                name: '🎯 進捗状況',
                value: `現在: ${currentTotal.toLocaleString()}字\n目標: ${targetChars.toLocaleString()}字\n進捗率: ${progressRate}%`,
                inline: true
            });
        }

        await safeReply(interaction, { embeds: [embed] });

    } catch (error) {
        console.error('進捗グラフ取得エラー:', error);
        await safeReply(interaction, '❌ 進捗グラフの表示中にエラーが発生しました。');
    }
}

// 時間統計表示処理
async function handleTimeStatistics(interaction) {
    if (!interaction.isRepliable()) {
        console.log('インタラクション期限切れ');
        return;
    }

    try {
        await interaction.deferReply();
    } catch (deferError) {
        console.error('deferReply失敗:', deferError);
        return;
    }

    try {
        const workIdStr = interaction.options.getString('作品'); // 作品選択（任意）
        const period = interaction.options.getString('期間') || '今月';

        // 期間設定
        let startDate, endDate;
        switch (period) {
            case '今週':
                startDate = moment().startOf('week');
                endDate = moment().endOf('week');
                break;
            case '今月':
                startDate = moment().startOf('month');
                endDate = moment().endOf('month');
                break;
            case '先週':
                startDate = moment().subtract(1, 'week').startOf('week');
                endDate = moment().subtract(1, 'week').endOf('week');
                break;
            case '先月':
                startDate = moment().subtract(1, 'month').startOf('month');
                endDate = moment().subtract(1, 'month').endOf('month');
                break;
        }

        const sheets = getSheets();

        if (workIdStr) {
            // 特定作品の時間統計
            const workId = parseInt(workIdStr);
            const workData = await findWorkById(workId);
            if (!workData) {
                await safeReply(interaction, `❌ 選択された作品が見つかりません。`);
                return;
            }

            const timeSheetName = `${workData.title}_時間記録`;
            let response;
            try {
                response = await sheets.spreadsheets.values.get({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `${timeSheetName}!A:D`,
                });
            } catch (error) {
                await safeReply(interaction, `❌ 作品「${workData.title}」の時間記録が見つかりません。\n\n時間記録をするには：\n• \`/進捗報告\` で作業時間を入力\n• \`/時間記録\` で時間のみ記録\n\nいずれかの方法で記録してください。`);
                return;
            }

            const rows = response.data.values;
            if (!rows || rows.length <= 1) {
                await safeReply(interaction, `⏱️ 作品「${workData.title}」の時間記録はまだありません。\n\n\`/進捗報告\` または \`/時間記録\` で作業時間を記録してください。`);
                return;
            }

            // 期間内のデータを集計
            let totalTime = 0;
            let workDays = 0;
            const dailyTimes = {};
            const workContents = [];

            rows.slice(1).forEach(row => {
                const date = moment(row[0], 'YYYY-MM-DD');
                if (date.isBetween(startDate, endDate, null, '[]')) {
                    const time = parseInt(row[1]) || 0;
                    const content = row[2] || '';
                    totalTime += time;
                    workDays++;
                    
                    if (!dailyTimes[row[0]]) {
                        dailyTimes[row[0]] = 0;
                    }
                    dailyTimes[row[0]] += time;
                    
                    if (content) {
                        workContents.push(content);
                    }
                }
            });

            if (totalTime === 0) {
                await safeReply(interaction, `⏱️ 期間「${period}」に作品「${workData.title}」の時間記録はありません。`);
                return;
            }

            const avgTime = workDays > 0 ? Math.round(totalTime / workDays) : 0;
            const totalHours = Math.floor(totalTime / 60);
            const totalMinutes = totalTime % 60;
            const avgHours = Math.floor(avgTime / 60);
            const avgMinutes = avgTime % 60;

            // 最大・最小作業時間
            const dailyTimeValues = Object.values(dailyTimes);
            const maxTime = Math.max(...dailyTimeValues);
            const minTime = Math.min(...dailyTimeValues);

            const embed = new EmbedBuilder()
                .setColor(0xff6b6b)
                .setTitle(`⏱️ 時間統計 - ${workData.title}`)
                .setDescription(`期間: ${period} (${startDate.format('MM/DD')}〜${endDate.format('MM/DD')})`)
                .setTimestamp();

            // 基本統計
            embed.addFields(
                { name: '📊 基本統計', value: `**総作業時間**: ${totalHours}時間${totalMinutes}分\n**作業日数**: ${workDays}日\n**平均時間**: ${avgHours}時間${avgMinutes}分/日`, inline: false }
            );

            // 詳細統計
            if (dailyTimeValues.length > 1) {
                const maxHours = Math.floor(maxTime / 60);
                const maxMinutes = maxTime % 60;
                const minHours = Math.floor(minTime / 60);
                const minMinutes = minTime % 60;

                embed.addFields(
                    { name: '📈 詳細統計', value: `**最長作業**: ${maxHours}時間${maxMinutes}分\n**最短作業**: ${minHours}時間${minMinutes}分\n**作業継続率**: ${Math.round((workDays / endDate.diff(startDate, 'days')) * 100)}%`, inline: true }
                );
            }

            // 執筆効率（字数データがある場合）
            if (workData.totalChars > 0 && totalTime > 0) {
                const efficiency = Math.round(workData.totalChars / (totalTime / 60));
                embed.addFields({ 
                    name: '✍️ 執筆効率', 
                    value: `**現在の効率**: ${efficiency}字/時間\n**総字数**: ${workData.totalChars.toLocaleString()}字`, 
                    inline: true 
                });
            }

            // 作業内容サンプル（最新5件）
            if (workContents.length > 0) {
                const recentContents = workContents.slice(-5).reverse();
                const contentText = recentContents.map(content => 
                    `• ${content.length > 20 ? content.substring(0, 20) + '...' : content}`
                ).join('\n');
                
                embed.addFields({ 
                    name: '📝 最近の作業内容', 
                    value: contentText, 
                    inline: false 
                });
            }

            await safeReply(interaction, { embeds: [embed] });

        } else {
            // 全作品の時間統計概要
            const { getAllWorks } = require('../utils/database');
            const allWorks = await getAllWorks();
            const activeWorks = allWorks.filter(work => work.status === '着手中');
            
            if (activeWorks.length === 0) {
                await safeReply(interaction, `⏱️ 現在着手中の作品がありません。\n\n\`/作品登録\` で作品を登録し、\`/ステータス変更\` で「着手中」にしてから時間記録を始めてください。`);
                return;
            }

            let totalAllTime = 0;
            let totalWorkDays = 0;
            const workSummaries = [];

            for (const work of activeWorks) {
                try {
                    const timeSheetName = `${work.title}_時間記録`;
                    const response = await sheets.spreadsheets.values.get({
                        spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                        range: `${timeSheetName}!A:D`,
                    });

                    const rows = response.data.values;
                    if (rows && rows.length > 1) {
                        let workTotalTime = 0;
                        let workDays = 0;

                        rows.slice(1).forEach(row => {
                            const date = moment(row[0], 'YYYY-MM-DD');
                            if (date.isBetween(startDate, endDate, null, '[]')) {
                                const time = parseInt(row[1]) || 0;
                                workTotalTime += time;
                                workDays++;
                            }
                        });

                        if (workTotalTime > 0) {
                            totalAllTime += workTotalTime;
                            totalWorkDays += workDays;
                            
                            const workHours = Math.floor(workTotalTime / 60);
                            const workMinutes = workTotalTime % 60;
                            
                            workSummaries.push({
                                title: work.title,
                                time: workTotalTime,
                                days: workDays,
                                display: `${workHours}h${workMinutes}m (${workDays}日)`
                            });
                        }
                    }
                } catch (error) {
                    // 時間記録シートがない作品はスキップ
                    continue;
                }
            }

            if (totalAllTime === 0) {
                await safeReply(interaction, `⏱️ 期間「${period}」に時間記録はありません。\n\n\`/進捗報告\` または \`/時間記録\` で作業時間を記録してください。`);
                return;
            }

            // 作品別で時間順にソート
            workSummaries.sort((a, b) => b.time - a.time);

            const totalHours = Math.floor(totalAllTime / 60);
            const totalMinutes = totalAllTime % 60;
            const avgTime = totalWorkDays > 0 ? Math.round(totalAllTime / totalWorkDays) : 0;
            const avgHours = Math.floor(avgTime / 60);
            const avgMinutes = avgTime % 60;

            const embed = new EmbedBuilder()
                .setColor(0xff6b6b)
                .setTitle(`⏱️ 全作品時間統計`)
                .setDescription(`期間: ${period} (${startDate.format('MM/DD')}〜${endDate.format('MM/DD')})`)
                .addFields(
                    { name: '📊 全体統計', value: `**総作業時間**: ${totalHours}時間${totalMinutes}分\n**総作業日数**: ${totalWorkDays}日\n**平均時間**: ${avgHours}時間${avgMinutes}分/日\n**活動作品数**: ${workSummaries.length}作品`, inline: false }
                )
                .setTimestamp();

            // 作品別詳細（上位10作品まで）
            if (workSummaries.length > 0) {
                const workListText = workSummaries.slice(0, 10).map((work, index) => 
                    `${index + 1}. **${work.title}** - ${work.display}`
                ).join('\n');

                embed.addFields({ 
                    name: '📚 作品別時間', 
                    value: workListText, 
                    inline: false 
                });

                if (workSummaries.length > 10) {
                    embed.addFields({ 
                        name: '📝 その他', 
                        value: `他${workSummaries.length - 10}作品`, 
                        inline: false 
                    });
                }
            }

            await safeReply(interaction, { embeds: [embed] });
        }

    } catch (error) {
        console.error('時間統計取得エラー:', error);
        await safeReply(interaction, '❌ 時間統計の取得中にエラーが発生しました。');
    }
}

module.exports = {
    handleWorkRegistration,
    handleWorkList,
    handleStatusChange,
    handleProgressReport,
    handleProgressHistory,     // 新機能
    handleTimeRecord,          // 新機能
    handleProgressGraph,       // 新機能
    handleTimeStatistics,      // 新機能
    safeReply,                 // 共通ユーティリティ関数
    recordWorkTime             // ヘルパー関数（他モジュールでも使用可能）
};
