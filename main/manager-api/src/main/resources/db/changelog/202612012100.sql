-- 新增设备备忘录插件，供智能体在智控台中启用
SET @data_exists = (SELECT COUNT(*) FROM ai_model_provider WHERE id = 'SYSTEM_PLUGIN_DEVICE_MEMO');
SET @sql = IF(@data_exists = 0,
    'INSERT INTO `ai_model_provider` (`id`, `model_type`, `provider_code`, `name`, `fields`, `sort`, `creator`, `create_date`, `updater`, `update_date`)
     VALUES (''SYSTEM_PLUGIN_DEVICE_MEMO'', ''Plugin'', ''device_memo'', ''设备备忘录'', ''[]'', 46, 0, NOW(), 0, NOW())',
    'SELECT ''data already exists, skip'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
