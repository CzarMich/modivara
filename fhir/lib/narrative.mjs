// Narratives describe the exact generated model, never inferred clinical meaning.
const escape=value=>String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const json=value=>escape(JSON.stringify(value,null,2));
export function generatedProfileNarrative(resource) {
    if(resource.resourceType!=="StructureDefinition"||resource.text)return null;
    const metadata=Object.fromEntries(Object.entries(resource).filter(([key])=>!["text","snapshot","differential"].includes(key)));
    const sections=[];
    for(const [key,label]of [["differential","Authored constraints"],["snapshot","Resolved elements"]]){
        const elements=resource[key]?.element;
        if(!elements?.length)continue;
        sections.push("<h3>"+label+"</h3><table border=\"1\"><thead><tr><th>Element</th><th>Cardinality</th><th>Definition and constraints</th></tr></thead><tbody>"+
            elements.map(element=>"<tr><td>"+escape(element.id||element.path)+"</td><td>"+escape(element.min??"inherited")+".."+escape(element.max??"inherited")+"</td><td><pre>"+json(element)+"</pre></td></tr>").join("")+"</tbody></table>");
    }
    return {status:"generated",div:'<div xmlns="http://www.w3.org/1999/xhtml"><h2>'+escape(resource.title||resource.name||resource.id||"FHIR profile")+"</h2><p>"+escape(resource.description||"Generated model definition")+"</p><h3>Model identity and metadata</h3><pre>"+json(metadata)+"</pre>"+sections.join("")+"</div>"};
}
