// handlers/index.js の修正版

// 基本機能
const { handlePing, handleSheetsTest } = require('./basic');
// 作品管理
const { 
    handleWorkRegistration, 
    handleWorkList, 
    handleStatusChange, 
    handleProgressReport,
    handleProgressHistory,    // 新機能
    handleTimeRecord,         // 新機能
    handleProgressGraph,      // 新機能
    handleTimeStatistics      // 新機能
} = require('./work');
// 統計機能
const { 
    handleStatistics, 
    handleDetailedStatistics 
} = require('./statistics');
// 分析機能
const { 
    handlePaceAnalysis, 
    handleArchive, 
    handleWritingHabit, 
    handleWorkEvaluation 
} = require('./analysis');
// ヘルプ機能
const { handleHelp } = require('./help');

// コマンドハンドラーのマップ
const commandHandlers = {
    // 基本機能
    'ping': handlePing,
    'sheets-test': handleSheetsTest,
    // 作品管理
    '作品登録': handleWorkRegistration,
    '作品一覧': handleWorkList,
    'ステータス変更': handleStatusChange,
    '進捗報告': handleProgressReport,
    '進捗履歴': handleProgressHistory,    // 新機能
    '時間記録': handleTimeRecord,         // 新機能
    '進捗グラフ': handleProgressGraph,    // 新機能
    '時間統計': handleTimeStatistics,     // 新機能
    // 統計機能
    '統計': handleStatistics,
    '詳細統計': handleDetailedStatistics,
    // 分析機能
    'ペース分析': handlePaceAnalysis,
    'アーカイブ': handleArchive,
    '執筆習慣': handleWritingHabit,
    '作業評価': handleWorkEvaluation,
    // ヘルプ機能
    'ヘルプ': handleHelp
};

// インタラクション処理の統合関数（改善版）
async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand()) return;

    // タイムアウト対策：最初にインタラクションの有効性をチェック
    if (!interaction.isRepliable()) {
        console.log(`インタラクションが期限切れです: ${interaction.commandName}`);
        return;
    }

    const commandName = interaction.commandName;
    const handler = commandHandlers[commandName];

    if (!handler) {
        console.error(`未知のコマンド: ${commandName}`);
        
        try {
            if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
                await interaction.reply({ 
                    content: `コマンド「${commandName}」は実装されていません。`, 
                    ephemeral: true
                });
            }
        } catch (error) {
            console.error('未知コマンドレスポンス送信失敗:', error);
        }
        return;
    }

    const startTime = Date.now();
    console.log(`コマンド実行開始: ${commandName}`);

    try {
        // ハンドラー実行（各ハンドラー内でdeferReplyとエラーハンドリングを実行）
        await handler(interaction);
        
        const duration = Date.now() - startTime;
        console.log(`コマンド実行完了: ${commandName} (${duration}ms)`);

    } catch (error) {
        const duration = Date.now() - startTime;
        console.error(`コマンド実行エラー (${commandName}) [${duration}ms]:`, error);
        
        // 改善されたエラーハンドリング
        try {
            // インタラクションの現在の状態を確認
            if (!interaction.isRepliable()) {
                console.log('インタラクションが期限切れのため、エラーレスポンスを送信できません');
                return;
            }

            const errorMessage = `❌ コマンドの実行中にエラーが発生しました。\n\n**エラー詳細:**\n${error.message || 'サーバー内部エラー'}\n\nしばらく待ってから再度お試しください。`;
            
            if (interaction.deferred && !interaction.replied) {
                await interaction.editReply(errorMessage);
            } else if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({ 
                    content: errorMessage, 
                    ephemeral: true 
                });
            } else {
                // 既にreplied済みの場合はfollowUpを使用
                await interaction.followUp({ 
                    content: errorMessage, 
                    ephemeral: true 
                });
            }
            
        } catch (followUpError) {
            console.error('エラーレスポンス送信失敗:', followUpError);
            
            // Discord API のエラーコードで詳細を分析
            if (followUpError.code === 10062) {
                console.log('Unknown interaction - インタラクションが期限切れでした');
            } else if (followUpError.code === 40060) {
                console.log('Interaction has already been acknowledged - 既に応答済みでした');
            } else {
                console.error('予期しないエラーレスポンス失敗:', followUpError);
            }
        }
    }
}

// デバッグ用：インタラクション状態表示関数
function logInteractionState(interaction, context = '') {
    console.log(`${context} - インタラクション状態:`);
    console.log(`  - コマンド: ${interaction.commandName}`);
    console.log(`  - replied: ${interaction.replied}`);
    console.log(`  - deferred: ${interaction.deferred}`);
    console.log(`  - isRepliable: ${interaction.isRepliable()}`);
    console.log(`  - createdTimestamp: ${new Date(interaction.createdTimestamp).toISOString()}`);
}

module.exports = {
    handleInteraction,
    commandHandlers,
    logInteractionState // デバッグ用
};
