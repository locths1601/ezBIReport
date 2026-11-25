-- System catalog text can use a different collation from application metadata.
-- Resolve UNION ALL's result explicitly before returning it to the hash reader.
SELECT line COLLATE Latin1_General_100_BIN2 AS line FROM (
    SELECT CONCAT(N'OBJECT|',o.type,N'|',o.name,N'|',COALESCE(m.definition,N'')) line
    FROM sys.objects o LEFT JOIN sys.sql_modules m ON m.object_id=o.object_id WHERE o.schema_id=SCHEMA_ID(N'drp')
    UNION ALL
    SELECT CONCAT(N'COLUMN|',o.name,N'|',c.column_id,N'|',c.name,N'|',t.name,N'|',c.max_length,N'|',c.precision,N'|',c.scale,N'|',c.is_nullable,N'|',c.collation_name)
    FROM sys.columns c JOIN sys.objects o ON o.object_id=c.object_id JOIN sys.types t ON t.user_type_id=c.user_type_id WHERE o.schema_id=SCHEMA_ID(N'drp')
    UNION ALL
    SELECT CONCAT(N'CHECK|',o.name,N'|',o.definition,N'|',o.is_disabled,N'|',o.is_not_trusted) FROM sys.check_constraints o WHERE o.schema_id=SCHEMA_ID(N'drp')
    UNION ALL
    SELECT CONCAT(N'DEFAULT|',o.name,N'|',o.definition) FROM sys.default_constraints o WHERE o.schema_id=SCHEMA_ID(N'drp')
    UNION ALL
    SELECT CONCAT(N'INDEX|',o.name,N'|',i.name,N'|',i.type,N'|',i.is_unique,N'|',i.is_disabled,N'|',ic.key_ordinal,N'|',c.name)
    FROM sys.indexes i JOIN sys.objects o ON o.object_id=i.object_id JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id WHERE o.schema_id=SCHEMA_ID(N'drp')
    UNION ALL
    SELECT CONCAT(N'FK|',f.name,N'|',p.name,N'|',pc.name,N'|',r.name,N'|',rc.name,N'|',f.is_disabled,N'|',f.is_not_trusted)
    FROM sys.foreign_keys f JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=f.object_id JOIN sys.objects p ON p.object_id=f.parent_object_id JOIN sys.objects r ON r.object_id=f.referenced_object_id JOIN sys.columns pc ON pc.object_id=p.object_id AND pc.column_id=fc.parent_column_id JOIN sys.columns rc ON rc.object_id=r.object_id AND rc.column_id=fc.referenced_column_id WHERE f.schema_id=SCHEMA_ID(N'drp')
    UNION ALL
    SELECT CONCAT(N'TRIGGER|',t.name,N'|',t.is_disabled,N'|',t.is_not_for_replication)
    FROM sys.triggers t JOIN sys.objects o ON o.object_id=t.object_id WHERE o.schema_id=SCHEMA_ID(N'drp')
    UNION ALL
    SELECT CONCAT(N'ROLE|',r.name,N'|',r.type,N'|',owner.name)
    FROM sys.database_principals r LEFT JOIN sys.database_principals owner ON owner.principal_id=r.owning_principal_id WHERE r.name=N'drp_runtime'
    UNION ALL
    SELECT CONCAT(N'PERMISSION|',p.class_desc,N'|',p.state_desc,N'|',p.permission_name,N'|',CASE WHEN p.class=1 THEN CONCAT(OBJECT_SCHEMA_NAME(p.major_id),N'.',OBJECT_NAME(p.major_id)) WHEN p.class=3 THEN SCHEMA_NAME(p.major_id) ELSE N'' END,N'|',CASE WHEN p.class=1 AND p.minor_id>0 THEN COL_NAME(p.major_id,p.minor_id) ELSE N'' END)
    FROM sys.database_permissions p JOIN sys.database_principals r ON r.principal_id=p.grantee_principal_id WHERE r.name=N'drp_runtime'
    UNION ALL
    SELECT CONCAT(N'AUTHORROLE|',r.name,N'|',r.type,N'|',owner.name)
    FROM sys.database_principals r LEFT JOIN sys.database_principals owner ON owner.principal_id=r.owning_principal_id WHERE r.name=N'drp_dataset_author'
    UNION ALL
    SELECT CONCAT(N'AUTHORPERMISSION|',p.class_desc,N'|',p.state_desc,N'|',p.permission_name,N'|',CASE WHEN p.class=1 THEN CONCAT(OBJECT_SCHEMA_NAME(p.major_id),N'.',OBJECT_NAME(p.major_id)) WHEN p.class=3 THEN SCHEMA_NAME(p.major_id) ELSE N'' END,N'|',CASE WHEN p.class=1 AND p.minor_id>0 THEN COL_NAME(p.major_id,p.minor_id) ELSE N'' END)
    FROM sys.database_permissions p JOIN sys.database_principals r ON r.principal_id=p.grantee_principal_id WHERE r.name=N'drp_dataset_author'
) s ORDER BY line COLLATE Latin1_General_100_BIN2;
