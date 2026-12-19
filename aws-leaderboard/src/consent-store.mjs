import {UpdateCommand,DeleteCommand,QueryCommand,TransactWriteCommand} from '@aws-sdk/lib-dynamodb';
import {ConsentError} from './kid-core.mjs';
const key=id=>({pk:'CONSENT#'+id,sk:'AUTH'});
export function attachConsentStore(store){
  store.consentGet=id=>store.get(key(id));
  store.consentStart=async(id,claimHash)=>{
    try{
      await store.send(UpdateCommand,{Key:key(id),UpdateExpression:'SET #state=:processing, claimHash=:hash, expires=:expires',ExpressionAttributeNames:{'#state':'state'},ExpressionAttributeValues:{':processing':'processing',':hash':claimHash,':expires':Math.floor(Date.now()/1000)+86400},ConditionExpression:'attribute_not_exists(pk)'});
      return true;
    }catch(error){if(error.name==='ConditionalCheckFailedException')return false;throw error;}
  };
  store.consentClaimed=async(id,claimHash,result,environment='test')=>{
    const name=result.type+'Id';
    await store.send(UpdateCommand,{Key:key(id),UpdateExpression:'SET #state=:claimed, #id=:id, #environment=:environment, claimedAt=:time REMOVE expires',ExpressionAttributeNames:{'#state':'state','#id':name,'#environment':'environment'},ExpressionAttributeValues:{':claimed':'claimed',':id':result[name],':hash':claimHash,':processing':'processing',':environment':environment,':time':Date.now()},ConditionExpression:'claimHash=:hash AND #state=:processing'});
  };
  store.consentForPlayer=async playerId=>{
    const records=[];let cursor;
    for(let page=0;page<4;page++){
      const result=await store.send(QueryCommand,{IndexName:'consent-by-player',KeyConditionExpression:'playerId=:player AND #state=:claimed',ExpressionAttributeNames:{'#state':'state'},ExpressionAttributeValues:{':player':playerId,':claimed':'claimed'},Limit:25,ExclusiveStartKey:cursor});
      records.push(...(result.Items||[]).filter(record=>record.pk?.startsWith('CONSENT#')));
      cursor=result.LastEvaluatedKey;
      if(!cursor)return records;
    }
    throw new ConsentError(409,'There are too many saved verification records. Please contact support.');
  };
  store.consentRecover=async(id,sourceId,playerId,source,environment)=>{
    const receipt={state:'claimed',claimHash:'recovered',sessionId:source.sessionId,playerId,environment,claimedAt:source.claimedAt||0};
    try{
      await store.send(TransactWriteCommand,{TransactItems:[
        {ConditionCheck:{TableName:store.tableName,Key:key(sourceId),ConditionExpression:'#state=:claimed AND playerId=:player AND sessionId=:session AND (attribute_not_exists(#environment) OR #environment=:environment)',ExpressionAttributeNames:{'#state':'state','#environment':'environment'},ExpressionAttributeValues:{':claimed':'claimed',':player':playerId,':session':source.sessionId,':environment':environment}}},
        {Put:{TableName:store.tableName,Item:{...key(id),...receipt},ConditionExpression:'attribute_not_exists(pk)'}}
      ]});
    }catch(error){
      if(!['TransactionCanceledException','TransactionConflictException'].includes(error.name))throw error;
      const [existing,current]=await Promise.all([store.consentGet(id),store.consentGet(sourceId)]);
      if(existing?.state!=='claimed'||existing.playerId!==playerId||existing.sessionId!==source.sessionId||existing.environment!==environment||current?.state!=='claimed'||current.playerId!==playerId||current.sessionId!==source.sessionId||current.environment&&current.environment!==environment)throw new ConsentError(409,'Saved verification changed. Please retry.');
    }
    return receipt;
  };
  store.consentResolve=async(id,challengeId,sessionId)=>{
    try{await store.send(UpdateCommand,{Key:key(id),UpdateExpression:'SET sessionId=:session',ConditionExpression:'challengeId=:challenge AND attribute_not_exists(sessionId)',ExpressionAttributeValues:{':session':sessionId,':challenge':challengeId}});}
    catch(error){
      if(error.name!=='ConditionalCheckFailedException')throw error;
      const saved=await store.consentGet(id);
      if(saved?.challengeId!==challengeId||saved?.sessionId!==sessionId)throw new ConsentError(403,'The saved consent changed. Please retry verification.');
    }
  };
  store.consentBind=async(id,playerId)=>{
    try{await store.send(UpdateCommand,{Key:key(id),UpdateExpression:'SET playerId=:player',ConditionExpression:'attribute_exists(pk) AND (attribute_not_exists(playerId) OR playerId=:player)',ExpressionAttributeValues:{':player':playerId}});}
    catch(error){if(error.name==='ConditionalCheckFailedException')throw new ConsentError(403,'This consent belongs to a different player. Complete a new age check.');throw error;}
  };
  store.consentRemove=id=>store.send(DeleteCommand,{Key:key(id)});
  return store;
}
